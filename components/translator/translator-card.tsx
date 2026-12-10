"use client";

import { copyText } from "@/lib/copy-text";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { openExternal } from "@/lib/open-external";
import { buildGateCopy } from "@/lib/share-copy";
import { canUseShareSheet, shareLink } from "@/lib/share";
import { trackShare, trackShareAfterTrip } from "@/lib/track-share";
import { trackTranslationCompleted } from "@/lib/analytics-events";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRightLeft,
  Copy,
  Loader2,
  PencilLine,
  RefreshCcw,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";

import { useAutoResizeTextarea } from "@/hooks/use-auto-resize";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { MAX_INPUT_CHARS } from "@/lib/constants";
import type { PublicTranslator, TranslateResponse } from "@/lib/types";
import { useToast } from "@/components/providers/toast-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { ModeSelector } from "@/components/translator/mode-selector";
import { InstallCard } from "@/components/pwa/install-card";
import { PushCard } from "@/components/pwa/push-card";
import { ShareGateOverlay } from "@/components/translator/share-gate-overlay";
import { useShareUnlock } from "@/components/translator/use-share-unlock";
import type { GateConfig } from "@/lib/share-unlock/gate";
import { NextStyles, type NextStyleOption } from "@/components/translator/next-styles";
import { takeCarryText } from "@/lib/carry-text";
import { recordTranslation } from "@/lib/engagement";

const LOADING_COPY = "Composing your translation...";
const RESULT_PIN_TRANSLATOR_MAX = 96;
const RESULT_PIN_INPUT_MAX = 120;
const RESULT_PIN_OUTPUT_MAX = 260;
const RESULT_PIN_DESCRIPTION_MAX = 180;
const RESULT_PIN_WIDTH = 1000;
const RESULT_PIN_HEIGHT = 1500;
const RESULT_PIN_MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
type TranslationDirection = "forward" | "reverse";

function truncateShareText(value: string, maxLength: number) {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function normalizeText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function buildResultPinCta(translator: PublicTranslator) {
  const context =
    `${translator.name} ${translator.title || ""} ${translator.shortDescription || ""}`.toLowerCase();

  if (/(pirate|captain|sea|ship|corsair|buccaneer)/i.test(context)) {
    return "Try this translator, matey!";
  }
  if (/(stone age|caveman|prehistoric|neanderthal)/i.test(context)) {
    return "Try this translator, cave friend.";
  }
  if (/(gen z|slang|zoomer|tiktok|vibe|no cap)/i.test(context)) {
    return "Try this translator fr.";
  }
  if (
    /(professional|linkedin|business|formal|corporate|executive)/i.test(context)
  ) {
    return "Try this translator.";
  }
  if (/(shakespeare|old english|elizabethan|bard)/i.test(context)) {
    return "Try this translator, good sir.";
  }
  if (/(romantic|love|poetic|valentine)/i.test(context)) {
    return "Try this translator, my dear.";
  }
  if (/(comic|funny|joke|humor|comedy|meme)/i.test(context)) {
    return "Try this translator, laugh first.";
  }
  return "Try this translator";
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fitLineWithEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
) {
  if (!text) {
    return "";
  }
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }

  let output = text;
  while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) {
    output = output.slice(0, -1).trimEnd();
  }
  return `${output}…`;
}

function wrapTextByWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
) {
  const normalized = normalizeText(text);
  if (!normalized) {
    return [];
  }

  const words = normalized.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
    }

    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      continue;
    }

    let chunk = "";
    for (const char of word) {
      const chunkCandidate = `${chunk}${char}`;
      if (ctx.measureText(chunkCandidate).width <= maxWidth) {
        chunk = chunkCandidate;
      } else {
        if (chunk) {
          lines.push(chunk);
        }
        chunk = char;
      }
    }
    current = chunk;
  }

  if (current) {
    lines.push(current);
  }

  if (lines.length <= maxLines) {
    return lines;
  }

  const trimmed = lines.slice(0, maxLines);
  trimmed[maxLines - 1] = fitLineWithEllipsis(
    ctx,
    trimmed[maxLines - 1],
    maxWidth,
  );
  return trimmed;
}

async function canvasToPngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Canvas blob generation failed."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

const PIN_TEAL = "#14B8A6";
const PIN_TEAL_DARK = "#0F766E";
const PIN_CORAL = "#FF7A59";
const PIN_SKY = "#60C5F7";
const PIN_MIDNIGHT = "#0F172A";
const PIN_CREAM = "#fffaf1";
const PIN_MUTED = "#687086";

/** The site's heading font (Fredoka) as the browser resolved it, so the pin matches the brand. */
async function resolvePinFonts() {
  let display = '"Fredoka", "Nunito Sans", "Segoe UI", Arial, sans-serif';
  let body = '"Nunito Sans", "Segoe UI", Arial, sans-serif';
  try {
    const heading = document.querySelector(".font-display");
    if (heading) {
      display = `${getComputedStyle(heading).fontFamily}, ${display}`;
    }
    body = `${getComputedStyle(document.body).fontFamily}, ${body}`;
    await Promise.all([
      document.fonts.load(`700 40px ${display}`),
      document.fonts.load(`600 40px ${body}`),
    ]);
  } catch {
    // Fall back to the system fonts already in the stacks.
  }
  return { display, body };
}

function fitWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: (size: number) => string,
  maxWidth: number,
  maxHeight: number,
  sizes: { max: number; min: number; lineHeight: number },
) {
  for (let size = sizes.max; size >= sizes.min; size -= 2) {
    ctx.font = font(size);
    const lines = wrapTextByWidth(ctx, text, maxWidth, 60);
    const lineHeight = Math.round(size * sizes.lineHeight);
    if (lines.length * lineHeight <= maxHeight) {
      return { size, lines, lineHeight };
    }
  }
  // Still too long at the smallest size: keep what fits and end with an ellipsis.
  ctx.font = font(sizes.min);
  const lineHeight = Math.round(sizes.min * sizes.lineHeight);
  const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight));
  return { size: sizes.min, lines: wrapTextByWidth(ctx, text, maxWidth, maxLines), lineHeight };
}

async function buildResultPinBlob(params: {
  translatorTitle: string;
  inputText: string;
  outputText: string;
  cta: string;
}) {
  const W = RESULT_PIN_WIDTH;
  const H = RESULT_PIN_HEIGHT;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas context unavailable.");
  }
  const fonts = await resolvePinFonts();
  const display = (size: number, weight = 700) => `${weight} ${size}px ${fonts.display}`;
  const body = (size: number, weight = 600) => `${weight} ${size}px ${fonts.body}`;
  const M = 70;
  const CW = W - M * 2;

  // Cream page with soft brand blobs and a dot pattern.
  ctx.fillStyle = PIN_CREAM;
  ctx.fillRect(0, 0, W, H);
  const blob = (x: number, y: number, r: number, color: string, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  blob(W + 40, -20, 330, PIN_TEAL, 0.16);
  blob(-60, H - 380, 300, PIN_CORAL, 0.14);
  blob(W - 40, H - 120, 190, PIN_SKY, 0.2);
  ctx.fillStyle = "rgba(15,23,42,0.07)";
  for (let x = 24; x < W; x += 40) {
    for (let y = 24; y < H; y += 40) {
      ctx.fillRect(x, y, 3, 3);
    }
  }

  // Brand row.
  const logo = 84;
  drawRoundedRect(ctx, M, 64, logo, logo, 24);
  const logoGradient = ctx.createLinearGradient(M, 64, M + logo, 64 + logo);
  logoGradient.addColorStop(0, "#2DD4BF");
  logoGradient.addColorStop(1, PIN_TEAL_DARK);
  ctx.fillStyle = logoGradient;
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.font = display(40, 700);
  ctx.fillText("ST", M + logo / 2, 64 + logo / 2 + 2);
  ctx.textAlign = "left";
  ctx.fillStyle = PIN_MIDNIGHT;
  ctx.font = display(58, 700);
  ctx.fillText("SayTwist", M + logo + 22, 64 + logo / 2 + 2);

  // Translator name.
  ctx.textBaseline = "top";
  ctx.textAlign = "center";
  const title = truncateShareText(params.translatorTitle, 72);
  const titleFit = fitWrappedText(ctx, title, (size) => display(size, 700), CW, 150, {
    max: 74,
    min: 46,
    lineHeight: 1.08,
  });
  ctx.fillStyle = PIN_MIDNIGHT;
  let y = 196;
  for (const line of titleFit.lines.slice(0, 2)) {
    ctx.font = display(titleFit.size, 700);
    ctx.fillText(line, W / 2, y);
    y += titleFit.lineHeight;
  }
  ctx.fillStyle = PIN_CORAL;
  drawRoundedRect(ctx, W / 2 - 70, y + 8, 140, 10, 5);
  ctx.fill();
  y += 52;

  // "You wrote" card.
  const beforeText = truncateShareText(params.inputText, 120);
  ctx.textAlign = "left";
  const beforeFit = fitWrappedText(ctx, beforeText, (size) => body(size, 600), CW - 80, 108, {
    max: 40,
    min: 30,
    lineHeight: 1.3,
  });
  const beforeH = 40 + 34 + 14 + beforeFit.lines.length * beforeFit.lineHeight + 34;
  drawRoundedRect(ctx, M, y, CW, beforeH, 36);
  ctx.fillStyle = "#fff4e8";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#ded9cf";
  ctx.stroke();
  ctx.fillStyle = PIN_MUTED;
  ctx.font = body(26, 800);
  ctx.fillText("YOU WROTE", M + 40, y + 34);
  ctx.fillStyle = PIN_MIDNIGHT;
  ctx.font = body(beforeFit.size, 600);
  let textY = y + 34 + 26 + 18;
  for (const line of beforeFit.lines) {
    ctx.fillText(line, M + 40, textY);
    textY += beforeFit.lineHeight;
  }
  const beforeBottom = y + beforeH;

  // Footer band geometry first, so the result card can fill the space between.
  const footerH = 176;
  const footerY = H - 64 - footerH;
  const cardY = beforeBottom + 70;
  const cardH = footerY - 48 - cardY;

  // Arrow badge between the cards.
  ctx.fillStyle = PIN_CORAL;
  ctx.beginPath();
  ctx.arc(W / 2, beforeBottom + 34, 40, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(W / 2, beforeBottom + 18);
  ctx.lineTo(W / 2, beforeBottom + 50);
  ctx.moveTo(W / 2 - 16, beforeBottom + 36);
  ctx.lineTo(W / 2, beforeBottom + 52);
  ctx.lineTo(W / 2 + 16, beforeBottom + 36);
  ctx.stroke();

  // Result card: navy offset shadow, teal border, white fill.
  drawRoundedRect(ctx, M + 12, cardY + 14, CW, cardH, 48);
  ctx.fillStyle = PIN_MIDNIGHT;
  ctx.fill();
  drawRoundedRect(ctx, M, cardY, CW, cardH, 48);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = PIN_TEAL;
  ctx.stroke();

  const chipText = "TWISTED";
  ctx.font = body(30, 800);
  const chipW = ctx.measureText(chipText).width + 56;
  drawRoundedRect(ctx, M + 40, cardY - 24, chipW, 52, 26);
  ctx.fillStyle = PIN_TEAL;
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(chipText, M + 40 + 28, cardY + 2);
  ctx.textBaseline = "top";

  // Result text: biggest size that fits, centred in the card.
  const padX = 52;
  const textTop = cardY + 56;
  const textArea = cardH - 56 - 44;
  const resultFit = fitWrappedText(
    ctx,
    truncateShareText(params.outputText, 260),
    (size) => display(size, 600),
    CW - padX * 2,
    textArea,
    { max: 120, min: 36, lineHeight: 1.22 },
  );
  ctx.fillStyle = PIN_MIDNIGHT;
  ctx.textAlign = "center";
  ctx.font = display(resultFit.size, 600);
  const blockH = resultFit.lines.length * resultFit.lineHeight;
  let ry = textTop + Math.max(0, (textArea - blockH) / 2);
  for (const line of resultFit.lines) {
    ctx.fillText(line, W / 2, ry);
    ry += resultFit.lineHeight;
  }

  // Footer call to action.
  drawRoundedRect(ctx, M, footerY, CW, footerH, 44);
  ctx.fillStyle = PIN_MIDNIGHT;
  ctx.fill();
  const cta = truncateShareText(params.cta, 60);
  let ctaSize = 44;
  while (ctaSize > 30) {
    ctx.font = display(ctaSize, 700);
    if (ctx.measureText(cta).width <= CW - 80) break;
    ctaSize -= 2;
  }
  ctx.font = display(ctaSize, 700);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(fitLineWithEllipsis(ctx, cta, CW - 80), W / 2, footerY + 58);
  ctx.fillStyle = PIN_CORAL;
  ctx.font = display(58, 700);
  ctx.fillText("saytwist.com  →", W / 2, footerY + 120);

  return canvasToPngBlob(canvas);
}

interface TranslatorCardProps {
  translator: PublicTranslator;
  shareUrl?: string;
  pinImageUrl?: string;
  attributionEnabled?: boolean;
  nextStyles?: NextStyleOption[];
  /**
   * Ad rendered straight after the result, ahead of More styles and the install
   * guide. Hidden until the first result exists (so it never sits right under
   * the input and button), then kept mounted so it is requested only once.
   */
  adSlot?: ReactNode;
  /** Share-to-reveal settings; omitted or disabled means results are never locked. */
  shareGate?: GateConfig;
}

const SHARE_GATE_OFF: GateConfig = { enabled: false, freeResults: 2, passHours: 0 };

function PinterestIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={className}
      fill="currentColor"
    >
      <path d="M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z" />
    </svg>
  );
}

/**
 * Share the page on the host the visitor is on (saytwist.com or the
 * translator.whattypeof.com mirror), without query strings or hashes.
 * The server-provided canonical URL is only a fallback.
 */
function currentPageUrl(fallback?: string) {
  if (typeof window === "undefined") return fallback || "";
  return `${window.location.origin}${window.location.pathname}`;
}

export function TranslatorCard({
  translator,
  shareUrl,
  attributionEnabled = false,
  nextStyles = [],
  adSlot = null,
  shareGate = SHARE_GATE_OFF,
}: TranslatorCardProps) {
  const initialMode = translator.modes[0]?.key || "";
  const storagePrefix = useMemo(
    () => `saytwist:${translator.slug}`,
    [translator.slug],
  );

  const [inputText, setInputText] = useLocalStorage<string>(
    `${storagePrefix}:last-input`,
    "",
  );
  const [outputText, setOutputText] = useLocalStorage<string>(
    `${storagePrefix}:last-output`,
    "",
  );
  const [translatedSourceText, setTranslatedSourceText] = useLocalStorage<string>(
    `${storagePrefix}:last-source-used`,
    "",
  );
  const [modeKey, setModeKey] = useLocalStorage<string>(
    `${storagePrefix}:last-mode`,
    initialMode,
  );
  const [direction, setDirection] = useLocalStorage<TranslationDirection>(
    `${storagePrefix}:last-direction`,
    "forward",
  );

  const [isLoading, setIsLoading] = useState(false);
  const [isPreparingResultPin, setIsPreparingResultPin] = useState(false);
  const [resultPinMediaUrl, setResultPinMediaUrl] = useState<string | null>(
    null,
  );
  const [resultPinError, setResultPinError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [hasShownResult, setHasShownResult] = useState(false);
  // Adjusting state during render (not in an effect) keeps the reveal sticky
  // without an extra render pass.
  if (!hasShownResult && outputText.trim()) {
    setHasShownResult(true);
  }

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const outputRef = useRef<HTMLTextAreaElement | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const revealNextResultRef = useRef(false);
  const resultPinRequestIdRef = useRef(0);
  const attributionReadyRef = useRef<Promise<void>>(Promise.resolve());
  const attributionLandingPendingRef = useRef(false);
  const attributionInputTrackedRef = useRef(false);
  const attributionViewKeyRef = useRef<string | null>(null);
  const attributionInputKeyRef = useRef<string | null>(null);

  const { toast } = useToast();
  const hasModeOptions =
    translator.showModeSelector && translator.modes.length > 1;
  const isReverse = direction === "reverse";
  const activeInputLabel = isReverse
    ? translator.targetLabel
    : translator.sourceLabel;
  const activeOutputLabel = isReverse
    ? translator.sourceLabel
    : translator.targetLabel;

  useAutoResizeTextarea(inputRef, inputText);
  useAutoResizeTextarea(outputRef, outputText);

  const {
    locked: resultLocked,
    status: shareGateStatus,
    registerFreshResult,
    beginShare,
    revealNow,
  } = useShareUnlock({
    config: shareGate,
    translatorSlug: translator.slug,
    outputText,
    onUnlocked: () =>
      toast({
        title: "Unlocked",
        description: "Thanks for sharing. Enjoy your twist.",
      }),
  });

  useEffect(() => {
    if (!translator.modes.some((mode) => mode.key === modeKey) && initialMode) {
      setModeKey(initialMode);
    }
  }, [initialMode, modeKey, setModeKey, translator.modes]);

  useEffect(() => {
    if (direction !== "forward" && direction !== "reverse") {
      setDirection("forward");
    }
  }, [direction, setDirection]);

  useEffect(
    () => () => {
      if (typeof window !== "undefined") {
        window.speechSynthesis?.cancel();
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSpeechSupported("speechSynthesis" in window);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!outputText.trim() || !revealNextResultRef.current) return;
    revealNextResultRef.current = false;

    const frame = window.requestAnimationFrame(() => {
      const isMobile =
        window.matchMedia?.("(max-width: 767px)").matches ?? true;
      if (!isMobile) return;
      const reduceMotion =
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false;
      const result = resultRef.current;
      if (typeof result?.scrollIntoView === "function") {
        result.scrollIntoView({
          behavior: reduceMotion ? "auto" : "smooth",
          block: "start",
        });
      }
      result?.focus({ preventScroll: true });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [outputText]);

  useEffect(() => {
    if (!attributionEnabled || typeof window === "undefined") return;
    const eventKey = () => window.crypto.randomUUID();
    attributionViewKeyRef.current ||= eventKey();
    attributionInputKeyRef.current ||= eventKey();

    async function post(path: string, body: Record<string, string>) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 1_500);
      try {
        await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          credentials: "same-origin",
          signal: controller.signal,
        });
      } catch {
        // Attribution is best-effort and cannot block translator use.
      } finally {
        window.clearTimeout(timer);
      }
    }

    const current = new URL(window.location.href);
    const pinRef = current.searchParams.get("pin_ref");
    const utmSource = current.searchParams.get("utm_source");
    const utmMedium = current.searchParams.get("utm_medium");
    const utmCampaign = current.searchParams.get("utm_campaign");
    const utmContent = current.searchParams.get("utm_content");
    for (const key of [
      "pin_ref",
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
    ]) {
      current.searchParams.delete(key);
    }

    const hasPlausibleLanding =
      /^pa_[A-Za-z0-9_-]{32}$/.test(pinRef || "") &&
      utmSource === "pinterest" &&
      utmMedium === "organic" &&
      Boolean(utmCampaign && utmContent);
    attributionLandingPendingRef.current = hasPlausibleLanding;
    const landing = hasPlausibleLanding
      ? post("/api/growth/attribution/landing", {
          pinRef: pinRef!,
          utmSource: utmSource!,
          utmMedium: utmMedium!,
          utmCampaign: utmCampaign!,
          utmContent: utmContent!,
          destinationPath: `${current.pathname}${current.search}`,
          eventKey: eventKey(),
        })
      : Promise.resolve();

    attributionReadyRef.current = landing.finally(() => {
      attributionLandingPendingRef.current = false;
    });
    void attributionReadyRef.current.then(async () => {
      await post("/api/growth/attribution/event", {
        type: "TRANSLATOR_VIEW",
        translatorSlug: translator.slug,
        eventKey: attributionViewKeyRef.current || eventKey(),
      });
    });
  }, [attributionEnabled, translator.slug]);

  // A "same text, new style" click from another translator hands its text over.
  // Translate it straight away so the visitor lands on a finished result.
  const carryHandledRef = useRef(false);
  useEffect(() => {
    if (carryHandledRef.current) return;
    carryHandledRef.current = true;
    const carried = takeCarryText();
    if (!carried) return;
    setInputText(carried);
    setOutputText("");
    setTranslatedSourceText("");
    void translate(carried);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function trackInputStarted(nextValue: string) {
    if (
      !attributionEnabled ||
      attributionInputTrackedRef.current ||
      !nextValue.trim()
    )
      return;
    attributionInputTrackedRef.current = true;
    const eventKey =
      attributionInputKeyRef.current || window.crypto.randomUUID();
    attributionInputKeyRef.current = eventKey;
    void attributionReadyRef.current.then(async () => {
      try {
        await fetch("/api/growth/attribution/event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "INPUT_STARTED",
            translatorSlug: translator.slug,
            eventKey,
          }),
          credentials: "same-origin",
        });
      } catch {
        // Attribution is best-effort and cannot block translator input.
      }
    });
  }

  function clearPreparedResultPin() {
    resultPinRequestIdRef.current += 1;
    setResultPinMediaUrl(null);
    setResultPinError(null);
    setIsPreparingResultPin(false);
  }

  async function translate(textOverride?: string) {
    const sourceText = (textOverride ?? inputText).trim();
    if (!sourceText) {
      setError("Please enter some text first.");
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      if (attributionEnabled && attributionLandingPendingRef.current) {
        await Promise.race([
          attributionReadyRef.current,
          new Promise<void>((resolve) => window.setTimeout(resolve, 1_200)),
        ]);
      }
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: sourceText,
          translatorSlug: translator.slug,
          modeKey: translator.showModeSelector ? modeKey : undefined,
          direction,
        }),
      });

      const payload = (await response.json()) as TranslateResponse;

      if (!response.ok || !payload.ok) {
        setError(
          payload.ok
            ? "We couldn't refine that text just now."
            : payload.error.message,
        );
        return;
      }

      clearPreparedResultPin();
      revealNextResultRef.current = true;
      setTranslatedSourceText(sourceText);
      setOutputText(payload.result);
      trackTranslationCompleted({
        translatorSlug: translator.slug,
        modeKey: translator.showModeSelector ? modeKey : undefined,
        direction,
        inputLength: sourceText.length,
      });
      recordTranslation();
      const locked = registerFreshResult(payload.result);
      // Prepare the pin image now so the share tap can open Pinterest at once
      // (phones need the tap itself to open the share sheet).
      if (locked || canUseShareSheet()) {
        void prepareResultPin({
          sourceText,
          translatedText: payload.result,
          announceFailure: false,
        });
      }
    } catch {
      setError("We couldn't refine that text just now.");
    } finally {
      setIsLoading(false);
    }
  }

  function handleSwap() {
    setDirection(direction === "forward" ? "reverse" : "forward");
    setTranslatedSourceText(outputText);
    setInputText(outputText);
    setOutputText(inputText);
    clearPreparedResultPin();
    setError(null);
  }

  async function handleCopy(value: string, label: "Input" | "Output") {
    if (!value.trim()) {
      return;
    }

    if (await copyText(value)) {
      toast({
        title: `${label} copied`,
        description: `${label} text is now in your clipboard.`,
      });
    } else {
      toast({
        title: "Copy failed",
        description: "Your browser blocked clipboard access.",
        variant: "error",
      });
    }
  }

  function handleClear() {
    setInputText("");
    setOutputText("");
    setTranslatedSourceText("");
    clearPreparedResultPin();
    setError(null);
  }

  function handleEditInput() {
    const reduceMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    inputRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center",
    });
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleSpeakOutput() {
    if (!speechSupported) {
      toast({
        title: "Speech unavailable",
        description: "This browser does not support text-to-speech.",
        variant: "error",
      });
      return;
    }

    if (!outputText.trim()) {
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(outputText);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function shareInAppBrowser(text: string) {
    await shareLinkAndTrack({
      title: translator.name,
      text,
      url: sharePageUrl("user_share", "translator_share"),
    });
  }

  /** Page link to share: this host and translator, with the result pin as its preview image when there is one. */
  function sharePageUrl(medium: string, campaign: string, mediaUrl?: string | null) {
    const url = new URL(currentPageUrl(shareUrl));
    url.searchParams.set("utm_source", "pinterest");
    url.searchParams.set("utm_medium", medium);
    url.searchParams.set("utm_campaign", campaign);
    const pin = mediaUrl?.match(/\/(rp-[a-z0-9]+-[a-f0-9]{12}\.png)$/)?.[1];
    if (pin) url.searchParams.set("rp", pin);
    return url.toString();
  }

  function handlePinterestShare() {
    // Pinterest's own in-app browser cannot open Pinterest's pin-creation page,
    // so use the phone's share sheet (or copy the link) there instead.
    const description = `${translator.name} — ${translator.shortDescription}`;
    if (typeof window !== "undefined" && (isInAppBrowser() || canUseShareSheet())) {
      void shareLinkAndTrack({
        title: translator.name,
        text: description,
        url: sharePageUrl("user_share", "translator_share"),
      });
      return;
    }
    const mediaUrl = `${window.location.origin}/translators/${translator.slug}/pin-image`;
    const intentUrl = new URL("https://www.pinterest.com/pin/create/button/");
    intentUrl.searchParams.set("url", sharePageUrl("user_share", "translator_share"));
    intentUrl.searchParams.set("media", mediaUrl);
    intentUrl.searchParams.set("description", description);

    trackShareAfterTrip(translator.slug, "pinterest_page");
    openExternal(intentUrl.toString());
  }

  async function shareLinkAndTrack(data: { title: string; text: string; url: string }, track = true) {
    const outcome = await shareLink(data);
    if (track && outcome === "shared") trackShare(translator.slug, "share_sheet");
    if (track && outcome === "copied") trackShare(translator.slug, "copy_link");
    if (outcome === "copied") {
      toast({
        title: "Link copied",
        description: "Paste it in Pinterest, Messages or any app to share.",
      });
    } else if (outcome === "failed") {
      toast({
        title: "Share unavailable",
        description: "Copy the page address from your browser menu to share it.",
        variant: "error",
      });
    }
    return outcome;
  }

  function handleGateShare() {
    const pageUrl = sharePageUrl("user_share", "share_unlock", resultPinMediaUrl);
    const text = truncateShareText(
      `${translator.name}: ${outputText}`,
      RESULT_PIN_DESCRIPTION_MAX,
    );
    // Phones: Pinterest's own pin-creation link only opens the app's home screen,
    // so use the share sheet, which hands the page to the Pinterest app properly.
    if (canUseShareSheet()) {
      beginShare(
        () => shareLinkAndTrack({ title: translator.name, text, url: pageUrl }, false),
        "sheet",
      );
      return;
    }
    const mediaUrl =
      resultPinMediaUrl ||
      `${window.location.origin}/translators/${translator.slug}/pin-image`;
    const intentUrl = new URL("https://www.pinterest.com/pin/create/button/");
    intentUrl.searchParams.set("url", pageUrl);
    intentUrl.searchParams.set("media", mediaUrl);
    intentUrl.searchParams.set("description", text);
    beginShare(() => openExternal(intentUrl.toString()));
  }

  function openPinterestIntent(mediaUrl: string, translatedText: string) {
    const description = truncateShareText(
      `${translator.name}: ${translatedText}`,
      RESULT_PIN_DESCRIPTION_MAX,
    );
    if (canUseShareSheet()) {
      void shareLinkAndTrack({
        title: translator.name,
        text: description,
        url: sharePageUrl("user_share", "result_share", mediaUrl),
      });
      return;
    }
    const intentUrl = new URL("https://www.pinterest.com/pin/create/button/");
    intentUrl.searchParams.set("url", sharePageUrl("user_share", "result_share"));
    intentUrl.searchParams.set("media", mediaUrl);
    intentUrl.searchParams.set("description", description);

    trackShareAfterTrip(translator.slug, "pinterest_result");
    openExternal(intentUrl.toString());
  }

  async function uploadResultPinBlob(blob: Blob) {
    if (blob.size > RESULT_PIN_MAX_UPLOAD_BYTES) {
      throw new Error("Result image is too large to upload.");
    }

    const formData = new FormData();
    formData.append("image", blob, "result-pin.png");

    const response = await fetch("/api/pinterest/result-image", {
      method: "POST",
      body: formData,
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Result image upload failed (${response.status}).`);
    }

    const payload = (await response.json()) as {
      ok?: boolean;
      mediaUrl?: string;
    };

    if (!payload.ok || !payload.mediaUrl) {
      throw new Error("Result image upload did not return a media URL.");
    }

    return payload.mediaUrl;
  }

  async function prepareResultPin(options: {
    sourceText: string;
    translatedText: string;
    announceFailure: boolean;
  }) {
    if (typeof window === "undefined" || !options.translatedText.trim()) {
      return null;
    }

    const requestId = resultPinRequestIdRef.current + 1;
    resultPinRequestIdRef.current = requestId;

    setIsPreparingResultPin(true);
    setResultPinError(null);

    try {
      const blob = await buildResultPinBlob({
        translatorTitle: truncateShareText(
          translator.title || translator.name,
          RESULT_PIN_TRANSLATOR_MAX,
        ),
        inputText: truncateShareText(
          options.sourceText || "No source text provided.",
          RESULT_PIN_INPUT_MAX,
        ),
        outputText: truncateShareText(
          options.translatedText,
          RESULT_PIN_OUTPUT_MAX,
        ),
        cta: buildResultPinCta(translator),
      });
      const mediaUrl = await uploadResultPinBlob(blob);
      if (resultPinRequestIdRef.current !== requestId) {
        return null;
      }
      setResultPinMediaUrl(mediaUrl);
      setResultPinError(null);
      return mediaUrl;
    } catch {
      if (resultPinRequestIdRef.current === requestId) {
        setResultPinMediaUrl(null);
        setResultPinError("Unable to prepare Pinterest image right now.");
      }
      if (options.announceFailure) {
        toast({
          title: "Share unavailable",
          description:
            "Unable to generate Pinterest image right now. Please try again.",
          variant: "error",
        });
      }
      return null;
    } finally {
      if (resultPinRequestIdRef.current === requestId) {
        setIsPreparingResultPin(false);
      }
    }
  }

  async function handlePinterestResultShare() {
    if (typeof window === "undefined" || !outputText.trim()) {
      return;
    }

    if (isInAppBrowser()) {
      // No image upload or pop-up here: share the text and link straight away.
      await shareInAppBrowser(`${translator.name}: ${outputText}`);
      return;
    }

    if (isPreparingResultPin) {
      return;
    }

    if (resultPinMediaUrl) {
      openPinterestIntent(resultPinMediaUrl, outputText);
      return;
    }

    if (!translatedSourceText.trim()) {
      setResultPinError("Translate again before sharing this saved result.");
      return;
    }

    const preparedUrl = await prepareResultPin({
      sourceText: translatedSourceText,
      translatedText: outputText,
      announceFailure: true,
    });
    // Phones: go straight on (the share sheet needs no pop-up). Desktop keeps the
    // second tap, since a pop-up opened after waiting would be blocked.
    if (preparedUrl && canUseShareSheet()) openPinterestIntent(preparedUrl, outputText);
  }

  const resultShareLabel = isPreparingResultPin
    ? "Preparing image..."
    : resultPinMediaUrl
      ? "Continue to Pinterest"
      : resultPinError
        ? "Retry result image"
        : "Share result";

  return (
    <section className="relative mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
      <Card className="overflow-visible border-0 bg-transparent shadow-none">
        <div className="hidden">
          <div className="grid items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
            <div className="text-muted-ink flex items-center justify-between gap-2 text-sm font-semibold tracking-wide uppercase md:justify-start">
              <span>{activeInputLabel}</span>
              <span className="text-muted-ink text-xs font-medium md:ml-2">
                {inputText.length} / {MAX_INPUT_CHARS}
              </span>
            </div>

            {translator.showSwap ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={handleSwap}
                aria-label="Reverse translation direction"
                title="Reverse translation direction"
                disabled={isLoading}
                className="mx-auto"
              >
                <ArrowRightLeft className="h-4 w-4" />
              </Button>
            ) : (
              <div className="mx-auto h-9" />
            )}

            <h2 className="text-muted-ink text-left text-sm font-semibold tracking-wide uppercase md:text-right">
              {activeOutputLabel}
            </h2>
          </div>
        </div>

        {hasModeOptions ? (
          <div className="border-accent-200 mb-4 rounded-[1.5rem] border bg-[#fff0c7] px-4 py-3 shadow-[0_10px_30px_-24px_rgba(15,23,42,0.4)] sm:px-6">
            <ModeSelector
              value={modeKey}
              modes={translator.modes}
              onChange={setModeKey}
            />
          </div>
        ) : null}

        <div className="relative grid w-full grid-cols-1 gap-4 md:grid-cols-2 md:items-stretch md:gap-5">
          <div className="border-border flex h-full w-full min-w-0 flex-col rounded-[1.75rem] border bg-white p-4 shadow-[var(--shadow-soft)] sm:p-6">
            <div className="mb-2 flex items-center justify-between">
              <p className="font-display text-ink text-lg font-bold">
                {activeInputLabel}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void handleCopy(inputText, "Input")}
              >
                <Copy className="h-4 w-4" />
                Copy
              </Button>
            </div>
            <div className="flex flex-1 flex-col">
              <Textarea
                ref={inputRef}
                value={inputText}
                onChange={(event) => {
                  setInputText(event.target.value);
                  trackInputStarted(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    event.key === "Enter"
                  ) {
                    event.preventDefault();
                    void translate();
                  }
                }}
                placeholder={`Write your ${activeInputLabel.toLowerCase()} text here...`}
                aria-label="Input text"
                className="translator-textarea flex-1 md:flex-none"
              />

              {translator.showExamples && translator.examples.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {translator.examples.map((example) => (
                    <button
                      key={example.id}
                      type="button"
                      onClick={() => {
                        setInputText(example.value);
                        trackInputStarted(example.value);
                      }}
                      className="border-border bg-muted-surface text-muted-ink hover:border-brand-300 hover:text-ink rounded-full border px-3 py-1.5 text-xs font-bold transition"
                    >
                      {example.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-4 flex flex-wrap items-center gap-2 md:hidden">
                {translator.showSwap ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleSwap}
                    disabled={isLoading}
                  >
                    <ArrowRightLeft className="h-4 w-4" />
                    Reverse
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClear}
                  disabled={isLoading || (!inputText && !outputText)}
                  aria-label="Reset input and result"
                >
                  <Trash2 className="h-4 w-4" />
                  Clear
                </Button>
                <span className="text-muted-ink ml-auto text-xs tabular-nums">
                  {inputText.length} / {MAX_INPUT_CHARS}
                </span>
              </div>
            </div>
          </div>

          <div className="md:hidden">
            <Button
              type="button"
              aria-label="Twist my words"
              onClick={() => void translate()}
              disabled={isLoading}
              className="min-h-14 w-full rounded-2xl text-base shadow-[0_5px_0_#0d9488]"
            >
              {isLoading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Sparkles className="h-5 w-5" />
              )}
              {isLoading ? LOADING_COPY : "Twist my words"}
            </Button>
            {error ? (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700"
              >
                {error}
              </p>
            ) : null}
          </div>

          {translator.showSwap ? (
            <div className="relative z-10 hidden items-center justify-center md:absolute md:top-1/2 md:left-1/2 md:flex md:-translate-x-1/2 md:-translate-y-1/2">
              <Button
                type="button"
                size="icon"
                onClick={handleSwap}
                aria-label="Reverse translation direction"
                title="Reverse translation direction"
                disabled={isLoading}
                className="border-page bg-brand-500 hover:bg-brand-600 h-14 w-14 border-4 text-white shadow-[0_5px_0_#0d9488]"
              >
                <ArrowRightLeft className="h-5 w-5 rotate-90 md:rotate-0" />
              </Button>
            </div>
          ) : null}

          <div
            ref={resultRef}
            tabIndex={-1}
            aria-live="polite"
            aria-busy={isLoading}
            className={`border-brand-200 bg-brand-50 h-full w-full min-w-0 scroll-mt-24 flex-col rounded-[1.75rem] border p-4 shadow-[var(--shadow-soft)] sm:p-6 ${outputText.trim() || isLoading ? "flex" : "hidden md:flex"}`}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="font-display text-ink text-lg font-bold">
                {activeOutputLabel}
              </p>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleCopy(outputText, "Output")}
                  disabled={resultLocked}
                >
                  <Copy className="h-4 w-4" />
                  Copy
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleSpeakOutput}
                  disabled={
                    resultLocked ||
                    !speechSupported ||
                    (!outputText.trim() && !isSpeaking)
                  }
                >
                  {isSpeaking ? (
                    <Square className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                  {isSpeaking ? "Stop" : "Speak"}
                </Button>
              </div>
            </div>
            <div className="flex flex-1 flex-col">
              <div className={`relative flex flex-1 flex-col ${resultLocked ? "min-h-[21rem]" : ""}`}>
                <Textarea
                  ref={outputRef}
                  value={resultLocked ? outputText.replace(/\S/g, "x") : outputText}
                  onChange={() => undefined}
                  readOnly
                  aria-label="Output text"
                  aria-hidden={resultLocked || undefined}
                  tabIndex={resultLocked ? -1 : undefined}
                  placeholder={`Your ${activeOutputLabel.toLowerCase()} text appears here...`}
                  className={`translator-textarea border-brand-200 flex-1 bg-white/70 md:flex-none ${resultLocked ? "pointer-events-none h-full min-h-[21rem] blur-[7px] select-none" : ""}`}
                />
                {resultLocked ? (
                  <ShareGateOverlay
                    status={shareGateStatus}
                    preparing={isPreparingResultPin}
                    icon={<PinterestIcon className="h-4 w-4" />}
                    copy={buildGateCopy(translator.name, translator.slug)}
                    onShare={handleGateShare}
                    onRevealNow={revealNow}
                  />
                ) : null}
              </div>

              <div className="mt-3 min-h-8">
                {!outputText.trim() && !isLoading ? (
                  <p className="text-muted-ink text-xs">
                    Translate your text to generate an output in this style.
                  </p>
                ) : null}
                {!speechSupported ? (
                  <p className="sr-only">
                    Voice playback is not supported in this browser.
                  </p>
                ) : null}
              </div>

              {outputText.trim() && !resultLocked ? (
                <div className="border-brand-200 mt-3 space-y-3 border-t pt-4 md:hidden">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void translate()}
                      disabled={isLoading}
                    >
                      <RefreshCcw className="h-4 w-4" />
                      Try again
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleEditInput}
                    >
                      <PencilLine className="h-4 w-4" />
                      Edit input
                    </Button>
                  </div>
                  <p className="text-ink text-sm font-bold">
                    Made you smile? Share the twist 💌
                  </p>
                  <div className="flex flex-col gap-2">
                    <Button
                      type="button"
                      onClick={() => void handlePinterestResultShare()}
                      disabled={isLoading || isPreparingResultPin}
                      className="min-h-12 w-full gap-2 rounded-2xl bg-[#E60023] text-base font-extrabold text-white shadow-[0_4px_0_#a8001a] hover:bg-[#cc001f]"
                    >
                      {isPreparingResultPin ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <PinterestIcon className="h-5 w-5" />
                      )}
                      {resultShareLabel}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handlePinterestShare}
                      className="min-h-12 w-full gap-2 rounded-2xl border-2 border-[#E60023] text-base font-bold text-[#E60023] hover:bg-[#E60023]/10 hover:text-[#E60023]"
                    >
                      <PinterestIcon className="h-5 w-5" />
                      Share translator
                    </Button>
                  </div>
                  {resultPinError ? (
                    <p className="text-muted-ink text-xs">{resultPinError}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {adSlot && hasShownResult ? (
          <div data-testid="translator-result-ad" className="mt-5">
            {adSlot}
          </div>
        ) : null}

        {outputText.trim() && !isLoading ? (
          <NextStyles
            options={nextStyles}
            sourceText={translatedSourceText || inputText}
            currentSlug={translator.slug}
          />
        ) : null}

        {outputText.trim() && !isLoading ? <InstallCard /> : null}

        {outputText.trim() && !isLoading ? <PushCard /> : null}

        <div className="border-border mt-5 hidden flex-col gap-3 border-t border-dashed pt-5 md:flex">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              aria-label="Translate"
              onClick={() => void translate()}
              disabled={isLoading}
              className="hidden md:inline-flex"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Twist my words
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void translate()}
              disabled={isLoading || !inputText.trim()}
            >
              <RefreshCcw className="h-4 w-4" />
              Regenerate
            </Button>
            {translator.showSwap ? (
              <Button
                type="button"
                variant="ghost"
                onClick={handleSwap}
                disabled={isLoading}
                aria-label="Reverse translation direction"
                title="Reverse translation direction"
              >
                <ArrowRightLeft className="h-4 w-4" />
                Reverse
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              onClick={handleClear}
              disabled={isLoading}
            >
              <Trash2 className="h-4 w-4" />
              Clear
            </Button>
          </div>

          <div className="border-border/70 flex flex-wrap items-center gap-3 border-t pt-4">
            <p className="text-ink basis-full text-sm font-bold">
              Made you smile? Share the twist 💌
            </p>
            <Button
              type="button"
              onClick={() => void handlePinterestResultShare()}
              disabled={isLoading || !outputText.trim() || isPreparingResultPin}
              className="min-h-12 gap-2 rounded-2xl bg-[#E60023] px-5 text-base font-extrabold text-white shadow-[0_4px_0_#a8001a] hover:-translate-y-0.5 hover:bg-[#cc001f] focus-visible:ring-[#E60023]/60 disabled:bg-[#E60023]/65 disabled:text-white"
            >
              {isPreparingResultPin ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <PinterestIcon className="h-5 w-5" />
              )}
              {resultShareLabel}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handlePinterestShare}
              disabled={isLoading}
              className="min-h-12 gap-2 rounded-2xl border-2 border-[#E60023] px-5 text-base font-bold text-[#E60023] hover:border-[#E60023] hover:bg-[#E60023]/10 hover:text-[#E60023] focus-visible:ring-[#E60023]/60"
            >
              <PinterestIcon className="h-5 w-5" />
              Share translator
            </Button>
          </div>

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <p className="text-muted-ink text-xs">
              Direction:{" "}
              {isReverse
                ? `${translator.targetLabel} → ${translator.sourceLabel}`
                : `${translator.sourceLabel} → ${translator.targetLabel}`}
            </p>

            {isLoading ? (
              <p className="text-brand-700 text-sm">{LOADING_COPY}</p>
            ) : (
              <p className="text-muted-ink text-xs">
                Tip: Press Ctrl/Cmd + Enter to translate quickly.
              </p>
            )}
          </div>

          {error ? <p className="text-sm text-red-600">{error}</p> : null}
          {!error && resultPinError ? (
            <p className="text-muted-ink text-xs">{resultPinError}</p>
          ) : null}
          {!error && !resultPinError && resultPinMediaUrl ? (
            <p className="text-muted-ink text-xs">
              Result pin image is ready to share.
            </p>
          ) : null}
        </div>
      </Card>
    </section>
  );
}
