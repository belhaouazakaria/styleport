
import { GrowthPinterestConnectionStatus } from "@prisma/client";
import { z } from "zod";

import { NonRetryableGrowthJobError, RetryableGrowthJobError } from "@/lib/growth/errors";
import { requirePinterestConfiguration } from "@/lib/growth/pinterest/config";
import { budgetedPinterestFetch, PinterestGlobalBudgetBlocked } from "@/lib/growth/pinterest/global-budget";
import {
  analyticsDateRange,
  PINTEREST_CORE_ACCOUNT_METRICS,
  PINTEREST_CORE_PIN_METRICS,
} from "@/lib/growth/pinterest/analytics-contract";
import {
  pinterestAccountAnalyticsSchema,
  pinterestBoardsPageSchema,
  pinterestCreatePinResponseSchema,
  pinterestPinAnalyticsSchema,
  pinterestPinsPageSchema,
  pinterestTopPinsAnalyticsSchema,
  pinterestUserAccountSchema,
} from "@/lib/growth/pinterest/schemas";
import { getValidPinterestAccessToken } from "@/lib/growth/pinterest/tokens";
import { prisma } from "@/lib/prisma";

export interface PinterestRateLimitMetadata { limit: string | null; remaining: string | null; reset: string | null }

type PinterestAuthorizationFailure = "INVALID_CREDENTIAL" | "INSUFFICIENT_SCOPE" | "AUTHORIZATION_REJECTED";

export class PinterestApiError extends Error {
  readonly authorizationFailure: PinterestAuthorizationFailure | null;

  constructor(readonly status: number, readonly retryable: boolean, readonly retryAfterMs?: number, readonly providerCode: string | null = null, readonly providerMessage: string | null = null) {
    super([`Pinterest API request failed with HTTP ${status}.`, providerCode ? `Provider code: ${providerCode}.` : null, providerMessage].filter(Boolean).join(" "));
    const evidence = `${providerCode || ""} ${providerMessage || ""}`.toLowerCase();
    this.authorizationFailure = status === 401 || status === 403
      ? /scope|permission|not authorized|not authorised|access denied/.test(evidence)
        ? "INSUFFICIENT_SCOPE"
        : /invalid.{0,24}(token|credential)|expired.{0,24}(token|credential)|authentication/.test(evidence)
          ? "INVALID_CREDENTIAL"
          : "AUTHORIZATION_REJECTED"
      : null;
  }
}

export class PinterestPinAnalyticsUnavailableError extends NonRetryableGrowthJobError {
  readonly code = "PINTEREST_PIN_ANALYTICS_UNAVAILABLE";
}

/** The Pin was deleted on Pinterest (404, provider code 50). */
export class PinterestPinGoneError extends PinterestPinAnalyticsUnavailableError {}

/** Pinterest refuses an endpoint the app has not been granted (for example pin_edit).
 * The account and its token are fine, so this must never change the connection status. */
export class PinterestRestrictedFeatureError extends NonRetryableGrowthJobError {
  readonly code = "PINTEREST_RESTRICTED_FEATURE";
}

export class PinterestAuthorizationError extends NonRetryableGrowthJobError {
  constructor(readonly code: "PINTEREST_INVALID_CREDENTIAL" | "PINTEREST_INSUFFICIENT_SCOPES" | "PINTEREST_AUTHORIZATION_REJECTED", message: string) { super(message); }
}

export class PinterestCreateAmbiguousError extends Error {
  constructor(message: string, readonly rateLimit: PinterestRateLimitMetadata = { limit: null, remaining: null, reset: null }) { super(message); }
}

export class PinterestRateLimitError extends RetryableGrowthJobError {
  constructor(message: string, retryAfterMs: number | undefined, readonly rateLimit: PinterestRateLimitMetadata) { super(message, retryAfterMs); }
}

function rateLimitMetadata(headers: Headers): PinterestRateLimitMetadata {
  return { limit: headers.get("x-ratelimit-limit"), remaining: headers.get("x-ratelimit-remaining"), reset: headers.get("x-ratelimit-reset") };
}

function safePinterestProviderError(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { providerCode: null, providerMessage: null };
  const value = raw as Record<string, unknown>;
  const rawCode = typeof value.code === "number" && Number.isFinite(value.code) ? String(value.code) : typeof value.code === "string" ? value.code : null;
  const providerCode = rawCode && /^[A-Za-z0-9_.:-]{1,80}$/.test(rawCode) ? rawCode : null;
  if (typeof value.message !== "string") return { providerCode, providerMessage: null };
  const providerMessage = value.message
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|authorization)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]")
    .trim()
    .slice(0, 300) || null;
  return { providerCode, providerMessage };
}

function pinterestApiError(response: Response, raw: unknown) {
  const retryAfter = Number(response.headers.get("retry-after"));
  const evidence = safePinterestProviderError(raw);
  return new PinterestApiError(response.status, response.status === 429 || response.status >= 500, Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined, evidence.providerCode, evidence.providerMessage);
}

function authorizationError(error: PinterestApiError) {
  const code = error.authorizationFailure === "INVALID_CREDENTIAL"
    ? "PINTEREST_INVALID_CREDENTIAL"
    : error.authorizationFailure === "INSUFFICIENT_SCOPE"
      ? "PINTEREST_INSUFFICIENT_SCOPES"
      : "PINTEREST_AUTHORIZATION_REJECTED";
  return new PinterestAuthorizationError(code, error.message);
}

async function throwAuthenticatedPinterestError(accountId: string, error: PinterestApiError): Promise<never> {
  if (error.status === 401 || error.status === 403) {
    const needsReauthorization = error.status === 401 || error.authorizationFailure === "INSUFFICIENT_SCOPE" || error.authorizationFailure === "INVALID_CREDENTIAL";
    await prisma.growthPinterestAccount.updateMany({
      where: { id: accountId },
      data: { connectionStatus: needsReauthorization ? GrowthPinterestConnectionStatus.REAUTH_REQUIRED : GrowthPinterestConnectionStatus.DEGRADED, lastConnectionError: error.message },
    });
    throw authorizationError(error);
  }
  if (!error.retryable) throw new NonRetryableGrowthJobError(error.message);
  throw new RetryableGrowthJobError(error.message, error.retryAfterMs);
}

async function pinterestFetch<T>(params: {
  path: string; responseName: string; schema: z.ZodType<T>; accessToken: string; fetchImpl?: typeof fetch;
}): Promise<{ data: T; rateLimit: PinterestRateLimitMetadata }> {
  const config = requirePinterestConfiguration();
  if (!params.path.startsWith("/") || params.path.startsWith("//")) throw new Error("Invalid Pinterest API path.");
  const response = await budgetedPinterestFetch(`${config.apiBaseUrl}${params.path}`, {
    headers: { Authorization: `Bearer ${params.accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  }, params.fetchImpl || fetch);
  const metadata = rateLimitMetadata(response.headers);
  const raw: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw pinterestApiError(response, raw);
  }
  const parsed = params.schema.safeParse(raw);
  if (!parsed.success) throw new NonRetryableGrowthJobError(pinterestSchemaError(params.responseName, parsed.error.issues));
  return { data: parsed.data, rateLimit: metadata };
}

function pinterestSchemaError(responseName: string, issues: z.core.$ZodIssue[]) {
  const details = issues.slice(0, 3).map((issue) => {
    const path = issue.path.length
      ? issue.path.map((part) => typeof part === "number" ? String(part) : String(part).replace(/[^A-Za-z0-9_-]/g, "?").slice(0, 48)).join(".")
      : "response";
    return `${path} (${issue.code})`;
  }).join("; ");
  return `Pinterest ${responseName} was invalid at ${details || "response"}.`.slice(0, 500);
}

async function authenticatedPinterestGet<T>(params: {
  accountId: string; path: string; responseName: string; schema: z.ZodType<T>; fetchImpl?: typeof fetch;
}) {
  const accessToken = await getValidPinterestAccessToken(params.accountId, params.fetchImpl);
  try {
    return await pinterestFetch({ path: params.path, responseName: params.responseName, schema: params.schema, accessToken, fetchImpl: params.fetchImpl });
  } catch (error) {
    if (error instanceof PinterestApiError) {
      if (error.status === 404 && error.providerCode === "50" && /^\/pins\/[^/]+\/analytics(?:\?|$)/.test(params.path)) {
        throw new PinterestPinGoneError("Pinterest Pin no longer exists.");
      }
      if (error.status === 403 && error.providerCode === "29" && /^\/pins\/[^/]+\/analytics(?:\?|$)/.test(params.path)) {
        throw new PinterestPinAnalyticsUnavailableError("Pinterest does not permit analytics for this Pin.");
      }
      return throwAuthenticatedPinterestError(params.accountId, error);
    }
    throw error;
  }
}

export async function fetchPinterestUserAccountWithToken(accessToken: string, fetchImpl?: typeof fetch) {
  return pinterestFetch({ path: "/user_account", responseName: "user account response", schema: pinterestUserAccountSchema, accessToken, fetchImpl });
}

export async function getPinterestUserAccount(accountId: string, fetchImpl?: typeof fetch) {
  const accessToken = await getValidPinterestAccessToken(accountId, fetchImpl);
  try {
    return await fetchPinterestUserAccountWithToken(accessToken, fetchImpl);
  } catch (error) {
    if (error instanceof PinterestApiError) {
      return throwAuthenticatedPinterestError(accountId, error);
    }
    throw error;
  }
}

export async function getPinterestBoardsPage(accountId: string, bookmark?: string, fetchImpl?: typeof fetch) {
  const accessToken = await getValidPinterestAccessToken(accountId, fetchImpl);
  const query = new URLSearchParams({ page_size: "100" });
  if (bookmark) query.set("bookmark", bookmark);
  try {
    return await pinterestFetch({ path: `/boards?${query}`, responseName: "board inventory response", schema: pinterestBoardsPageSchema, accessToken, fetchImpl });
  } catch (error) {
    if (error instanceof PinterestApiError) {
      return throwAuthenticatedPinterestError(accountId, error);
    }
    throw error;
  }
}

export async function getPinterestPinsPage(accountId: string, bookmark?: string, fetchImpl?: typeof fetch, domain?: string) {
  const query = new URLSearchParams({ page_size: "250", pin_metrics: "false" });
  if (bookmark) query.set("bookmark", bookmark);
  if (domain) query.set("domain", domain);
  return authenticatedPinterestGet({
    accountId, path: `/pins?${query}`, responseName: "Pin inventory response", schema: pinterestPinsPageSchema, fetchImpl,
  });
}

export async function createPinterestPin(params: { accountId: string; boardId: string; title: string; description: string; link: string; imageUrl: string; imageBase64?: string; fetchImpl?: typeof fetch }) {
  // Direct media avoids provider-side remote image retrieval failures (HTTP 400 / 2786).
  // The caller must validate PNG bytes against the exact approved asset checksum.
  if (params.imageBase64 !== undefined &&
      (!/^[A-Za-z0-9+/]+={0,2}$/.test(params.imageBase64) ||
        params.imageBase64.length > 14_000_000)) {
    throw new NonRetryableGrowthJobError("Pinterest media payload is invalid.");
  }
  const config = requirePinterestConfiguration();
  const accessToken = await getValidPinterestAccessToken(params.accountId, params.fetchImpl);
  let response: Response;
  try {
    response = await budgetedPinterestFetch(`${config.apiBaseUrl}/pins`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ board_id: params.boardId, title: params.title, description: params.description, link: params.link,
        media_source: params.imageBase64 === undefined
          ? { source_type: "image_url", url: params.imageUrl, is_standard: true }
          : { source_type: "image_base64", content_type: "image/png", data: params.imageBase64, is_standard: true },
      }),
      signal: AbortSignal.timeout(15_000),
    }, params.fetchImpl || fetch);
  } catch (error) {
    // Admission failure proves no Pinterest write was attempted; never mark it
    // as a possibly published Pin or enter ambiguous-create reconciliation.
    if (error instanceof PinterestGlobalBudgetBlocked &&
        ["ADMISSION_CLOSED", "GLOBAL_QUOTA_EXHAUSTED",
          "PROVIDER_COOLDOWN", "UNSAFE_ENDPOINT"].includes(error.code)) throw error;
    throw new PinterestCreateAmbiguousError("Pinterest Create Pin ended without a confirmed response.");
  }
  const metadata = rateLimitMetadata(response.headers);
  const raw: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after"));
    if (response.status === 401 || response.status === 403) {
      const error = pinterestApiError(response, raw);
      const needsReauthorization = response.status === 401 || error.authorizationFailure === "INSUFFICIENT_SCOPE" || error.authorizationFailure === "INVALID_CREDENTIAL";
      await prisma.growthPinterestAccount.updateMany({ where: { id: params.accountId }, data: { connectionStatus: needsReauthorization ? GrowthPinterestConnectionStatus.REAUTH_REQUIRED : GrowthPinterestConnectionStatus.DEGRADED, lastConnectionError: error.message } });
      throw authorizationError(error);
    }
    if (response.status === 429) throw new PinterestRateLimitError("Pinterest rate limit reached.", Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined, metadata);
    if (response.status >= 500) throw new PinterestCreateAmbiguousError(`Pinterest Create Pin returned HTTP ${response.status}.`, metadata);
    const evidence = safePinterestProviderError(raw);
    throw new NonRetryableGrowthJobError(
      [`Pinterest Create Pin was rejected with HTTP ${response.status}.`,
        evidence.providerCode ? `Provider code: ${evidence.providerCode}.` : null,
        evidence.providerMessage].filter(Boolean).join(" ").slice(0, 500),
    );
  }
  const parsed = pinterestCreatePinResponseSchema.safeParse(raw);
  if (!parsed.success) throw new PinterestCreateAmbiguousError("Pinterest Create Pin returned an invalid potentially successful response.", metadata);
  return { data: parsed.data, rateLimit: metadata };
}

/** Live destination link of one owned Pin (one budgeted GET). Used to avoid
 * touching Pins whose link was already changed by hand. */
export async function getPinterestPinLink(params: { accountId: string; pinterestPinId: string; fetchImpl?: typeof fetch }) {
  if (!/^\d+$/.test(params.pinterestPinId)) throw new NonRetryableGrowthJobError("Invalid Pinterest Pin identifier.");
  const { data } = await authenticatedPinterestGet({
    accountId: params.accountId, path: `/pins/${params.pinterestPinId}`,
    responseName: "Pin response", schema: z.object({ link: z.string().nullable().optional() }).passthrough(),
    fetchImpl: params.fetchImpl,
  });
  return data.link ?? null;
}

/** Idempotent destination-link edit of an owned Pin (PATCH /pins/{id}).
 * Setting the same link twice is harmless, so a retry after an ambiguous
 * outcome cannot duplicate anything. Counts against the shared Pinterest budget. */
export async function updatePinterestPinLink(params: { accountId: string; pinterestPinId: string; link: string; fetchImpl?: typeof fetch }) {
  if (!/^\d+$/.test(params.pinterestPinId)) throw new NonRetryableGrowthJobError("Invalid Pinterest Pin identifier.");
  let parsedLink: URL;
  try { parsedLink = new URL(params.link); } catch { throw new NonRetryableGrowthJobError("Invalid Pin link."); }
  if (parsedLink.protocol !== "https:") throw new NonRetryableGrowthJobError("Invalid Pin link.");
  const config = requirePinterestConfiguration();
  const accessToken = await getValidPinterestAccessToken(params.accountId, params.fetchImpl);
  const response = await budgetedPinterestFetch(`${config.apiBaseUrl}/pins/${params.pinterestPinId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ link: parsedLink.href }),
    signal: AbortSignal.timeout(15_000),
  }, params.fetchImpl || fetch);
  const raw: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = pinterestApiError(response, raw);
    if ((response.status === 401 || response.status === 403) && /restricted feature/i.test(error.providerMessage || "")) {
      throw new PinterestRestrictedFeatureError(error.message);
    }
    if (response.status === 401 || response.status === 403) return throwAuthenticatedPinterestError(params.accountId, error);
    if (response.status === 429) throw new PinterestRateLimitError("Pinterest rate limit reached.", error.retryAfterMs, rateLimitMetadata(response.headers));
    throw error;
  }
  return { rateLimit: rateLimitMetadata(response.headers), link: typeof (raw as { link?: unknown } | null)?.link === "string" ? (raw as { link: string }).link : null };
}

function organicAnalyticsQuery(range: { startDate: string; endDate: string }, metrics: readonly string[]) {
  const valid = analyticsDateRange(range);
  return new URLSearchParams({
    start_date: valid.startDate,
    end_date: valid.endDate,
    from_claimed_content: "BOTH",
    pin_format: "ALL",
    app_types: "ALL",
    content_type: "ORGANIC",
    source: "YOUR_PINS",
    metric_types: metrics.join(","),
  });
}

export async function getPinterestAccountAnalytics(params: {
  accountId: string; startDate: string; endDate: string; fetchImpl?: typeof fetch;
}) {
  const query = organicAnalyticsQuery(params, PINTEREST_CORE_ACCOUNT_METRICS);
  query.set("split_field", "NO_SPLIT");
  return authenticatedPinterestGet({
    accountId: params.accountId,
    path: `/user_account/analytics?${query}`,
    responseName: "account analytics response",
    schema: pinterestAccountAnalyticsSchema,
    fetchImpl: params.fetchImpl,
  });
}

export async function getPinterestTopPinsAnalytics(params: {
  accountId: string; startDate: string; endDate: string; fetchImpl?: typeof fetch;
}) {
  const query = organicAnalyticsQuery(params, PINTEREST_CORE_ACCOUNT_METRICS);
  query.set("sort_by", "OUTBOUND_CLICK");
  query.set("num_of_pins", "50");
  return authenticatedPinterestGet({
    accountId: params.accountId,
    path: `/user_account/analytics/top_pins?${query}`,
    responseName: "top Pins response",
    schema: pinterestTopPinsAnalyticsSchema,
    fetchImpl: params.fetchImpl,
  });
}

export async function getPinterestPinAnalytics(params: {
  accountId: string; pinterestPinId: string; startDate: string; endDate: string; fetchImpl?: typeof fetch;
}) {
  if (!/^\d+$/.test(params.pinterestPinId)) throw new NonRetryableGrowthJobError("Invalid Pinterest Pin identifier.");
  const valid = analyticsDateRange(params);
  const query = new URLSearchParams({
    start_date: valid.startDate,
    end_date: valid.endDate,
    app_types: "ALL",
    metric_types: PINTEREST_CORE_PIN_METRICS.join(","),
    split_field: "NO_SPLIT",
  });
  return authenticatedPinterestGet({
    accountId: params.accountId,
    path: `/pins/${params.pinterestPinId}/analytics?${query}`,
    responseName: "Pin analytics response",
    schema: pinterestPinAnalyticsSchema,
    fetchImpl: params.fetchImpl,
  });
}
