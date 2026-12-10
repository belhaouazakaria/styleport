import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/providers/toast-provider";
import { TranslatorCard } from "@/components/translator/translator-card";
import type { PublicTranslator } from "@/lib/types";

const fetchMock = vi.fn();

const translator: PublicTranslator = {
  id: "tr_1",
  name: "Regal Rewrite",
  slug: "regal-rewrite",
  title: "Make Everyday English Sound Refined",
  subtitle: "Subtitle",
  shortDescription: "Description",
  sourceLabel: "Plain English",
  targetLabel: "Fancy English",
  seoTitle: null,
  seoDescription: null,
  isFeatured: true,
  iconName: "",
  showModeSelector: false,
  showSwap: true,
  showExamples: false,
  shareImagePath: null,
  shareImageUpdatedAt: null,
  primaryCategory: null,
  categories: [],
  modes: [
    {
      id: "m1",
      key: "classic-fancy",
      label: "Classic Fancy",
      description: "desc",
      sortOrder: 1,
    },
  ],
  examples: [],
  editorial: {
    about: null,
    whatItDoes: null,
    differenceDescription: null,
    bestUses: [],
    howToUse: [],
    tips: [],
    examples: [],
    faq: [],
  },
  editorialStatus: "INCOMPLETE",
  indexingEligibility: {
    deployedBaselineIndexable: true,
    deployedBaselineRobotsIndexable: false,
    newVersionIndexable: false,
    strictReviewIndexable: false,
    technicallyReady: false,
    currentVersionReviewed: false,
    reviewEnforcementEnabled: false,
    newVersionExclusionReasonCodes: ["TECHNICAL_EDITORIAL_INCOMPLETE"],
    strictReviewExclusionReasonCodes: ["TECHNICAL_EDITORIAL_INCOMPLETE", "CURRENT_EDITORIAL_NOT_REVIEWED"],
    reasons: [],
  },
};

function renderCard(attributionEnabled = false) {
  return render(
    <ToastProvider>
      <TranslatorCard
        translator={translator}
        attributionEnabled={attributionEnabled}
      />
    </ToastProvider>,
  );
}

describe("TranslatorCard", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    localStorage.clear();

    const canvasContext = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      measureText: (value: string) => ({ width: value.length * 10 }),
      fillText: vi.fn(),
      set fillStyle(_value: string | CanvasGradient) {},
      set strokeStyle(_value: string | CanvasGradient) {},
      set lineWidth(_value: number) {},
      set lineCap(_value: CanvasLineCap) {},
      set lineJoin(_value: CanvasLineJoin) {},
      set globalAlpha(_value: number) {},
      set font(_value: string) {},
      set textAlign(_value: CanvasTextAlign) {},
      set textBaseline(_value: CanvasTextBaseline) {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      canvasContext as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) => callback(new Blob(["pin"], { type: "image/png" })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("shows the result ad only after a result exists and keeps it mounted after clearing", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: "Good morrow to you." }),
    });

    render(
      <ToastProvider>
        <TranslatorCard translator={translator} adSlot={<p>Result ad</p>} />
      </ToastProvider>,
    );

    expect(screen.queryByText("Result ad")).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Input text"), "hello there");
    await userEvent.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);

    await waitFor(() => {
      expect(screen.getByText("Result ad")).toBeInTheDocument();
    });

    await userEvent.click(screen.getAllByRole("button", { name: /^clear$/i })[0]);
    await waitFor(() => {
      expect(screen.getByLabelText("Output text")).toHaveValue("");
    });
    expect(screen.getByText("Result ad")).toBeInTheDocument();
  });

  it("translates text and renders output", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: "Good morrow to you." }),
    });

    renderCard();

    const input = screen.getByLabelText("Input text");
    await userEvent.type(input, "hello there");

    await userEvent.click(
      screen.getAllByRole("button", { name: /^translate$/i })[0],
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Output text")).toHaveValue(
        "Good morrow to you.",
      );
    });
    expect(fetchMock.mock.calls.map(([path]) => path)).not.toContain(
      "/api/pinterest/result-image",
    );
  });

  it("orders the mobile flow as input, primary action, then result", () => {
    renderCard();

    const input = screen.getByLabelText("Input text");
    const primaryAction = screen.getByRole("button", {
      name: /twist my words/i,
    });
    const result = screen.getByLabelText("Output text").closest("[aria-live]");

    expect(input.compareDocumentPosition(primaryAction)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(primaryAction.compareDocumentPosition(result!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(result).toHaveClass("hidden");
  });

  it("prioritizes try again and edit input after a result", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: "Good morrow to you." }),
    });
    Element.prototype.scrollIntoView = vi.fn();

    renderCard();
    await userEvent.type(screen.getByLabelText("Input text"), "hello there");
    await userEvent.click(
      screen.getByRole("button", { name: /twist my words/i }),
    );

    expect(
      await screen.findByRole("button", { name: /try again/i }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /edit input/i })).toBeVisible();
  });

  it("supports keyboard shortcut ctrl/cmd + enter", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: "A refined line." }),
    });

    renderCard();

    const input = screen.getByLabelText("Input text");
    await userEvent.type(input, "quick line");
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it("clears persisted input and output", async () => {
    localStorage.setItem(
      "saytwist:regal-rewrite:last-input",
      JSON.stringify("hello"),
    );
    localStorage.setItem(
      "saytwist:regal-rewrite:last-output",
      JSON.stringify("refined"),
    );

    renderCard();

    expect(screen.getByLabelText("Input text")).toHaveValue("hello");
    expect(screen.getByLabelText("Output text")).toHaveValue("refined");

    await userEvent.click(screen.getByRole("button", { name: /clear/i }));

    expect(screen.getByLabelText("Input text")).toHaveValue("");
    expect(screen.getByLabelText("Output text")).toHaveValue("");
  });

  it("records view/input once and establishes a valid landing before translation", async () => {
    window.history.replaceState(
      {},
      "",
      `/?utm_source=pinterest&utm_medium=organic&utm_campaign=saytwist&utm_content=content&pin_ref=pa_${"a".repeat(32)}`,
    );
    const paths: string[] = [];
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.pathname
            : new URL(input.url).pathname;
      paths.push(path);
      if (path === "/api/translate")
        return {
          ok: true,
          json: async () => ({ ok: true, result: "Tracked output" }),
        };
      return { ok: true, json: async () => ({ ok: true, collected: true }) };
    });

    renderCard(true);
    const input = screen.getByLabelText("Input text");
    await userEvent.type(input, "hello");
    await userEvent.type(input, " again");
    await userEvent.click(
      screen.getAllByRole("button", { name: /^translate$/i })[0],
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Output text")).toHaveValue(
        "Tracked output",
      ),
    );

    expect(
      paths.indexOf("/api/growth/attribution/landing"),
    ).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf("/api/growth/attribution/landing")).toBeLessThan(
      paths.indexOf("/api/translate"),
    );
    const eventCalls = fetchMock.mock.calls.filter(
      ([path]) => path === "/api/growth/attribution/event",
    );
    const bodies = eventCalls.map(
      ([, init]) => JSON.parse(String(init?.body)) as { type: string },
    );
    expect(
      bodies.filter(({ type }) => type === "TRANSLATOR_VIEW"),
    ).toHaveLength(1);
    expect(bodies.filter(({ type }) => type === "INPUT_STARTED")).toHaveLength(
      1,
    );
  });

  it("does not enter the bounded attribution wait path for ordinary traffic without pin_ref", async () => {
    const timeoutSpy = vi.spyOn(window, "setTimeout");
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.pathname
            : new URL(input.url).pathname;
      if (path === "/api/translate")
        return {
          ok: true,
          json: async () => ({ ok: true, result: "No attribution delay" }),
        };
      return { ok: true, json: async () => ({ ok: true, collected: false }) };
    });

    renderCard(true);
    await userEvent.type(
      screen.getByLabelText("Input text"),
      "ordinary traffic",
    );
    await userEvent.click(
      screen.getAllByRole("button", { name: /^translate$/i })[0],
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Output text")).toHaveValue(
        "No attribution delay",
      ),
    );

    expect(timeoutSpy.mock.calls.some(([, delay]) => delay === 1_200)).toBe(
      false,
    );
  });

  it("prepares on the first result-share click and opens Pinterest only on the second", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: "Refined output" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, mediaUrl: "https://saytwist.com/generated/result.png" }) });
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    renderCard();
    await userEvent.type(screen.getByLabelText("Input text"), "Original source");
    await userEvent.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await userEvent.click((await screen.findAllByRole("button", { name: /share result/i }))[0]);

    const continueButtons = await screen.findAllByRole("button", { name: /continue to pinterest/i });
    expect(continueButtons).toHaveLength(2);
    expect(continueButtons[0]).toBeVisible();
    expect(openSpy).not.toHaveBeenCalled();

    await userEvent.click(screen.getAllByRole("button", { name: /continue to pinterest/i })[0]);
    expect(openSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps the translated source snapshot when the input is edited later", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: "Older result" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, mediaUrl: "https://saytwist.com/generated/result.png" }) });

    renderCard();
    const input = screen.getByLabelText("Input text");
    await userEvent.type(input, "Exact original");
    await userEvent.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await userEvent.clear(input);
    await userEvent.type(input, "Edited later");
    await userEvent.click((await screen.findAllByRole("button", { name: /share result/i }))[0]);

    await screen.findAllByRole("button", { name: /continue to pinterest/i });
    expect(localStorage.getItem("saytwist:regal-rewrite:last-source-used")).toBe(
      JSON.stringify("Exact original"),
    );
  });

  it("shows a retry state when result image preparation fails", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: "Refined output" }) })
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ ok: false }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, mediaUrl: "https://saytwist.com/generated/retried.png" }) });

    renderCard();
    await userEvent.type(screen.getByLabelText("Input text"), "Original source");
    await userEvent.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await userEvent.click((await screen.findAllByRole("button", { name: /share result/i }))[0]);

    expect((await screen.findAllByRole("button", { name: /retry result image/i }))[0]).toBeVisible();
    expect(screen.getAllByText(/unable to prepare pinterest image/i).length).toBeGreaterThan(0);

    await userEvent.click(screen.getAllByRole("button", { name: /retry result image/i })[0]);
    expect((await screen.findAllByRole("button", { name: /continue to pinterest/i }))[0]).toBeVisible();
  });

  it("invalidates a prepared image when a newer translation replaces the result", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: "First result" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, mediaUrl: "https://saytwist.com/generated/first.png" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: "Second result" }) });

    renderCard();
    const input = screen.getByLabelText("Input text");
    await userEvent.type(input, "First source");
    await userEvent.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await userEvent.click((await screen.findAllByRole("button", { name: /share result/i }))[0]);
    await screen.findAllByRole("button", { name: /continue to pinterest/i });

    await userEvent.clear(input);
    await userEvent.type(input, "Second source");
    await userEvent.click(screen.getAllByRole("button", { name: /try again/i })[0]);

    expect((await screen.findAllByRole("button", { name: /share result/i }))[0]).toBeVisible();
    expect(screen.queryByRole("button", { name: /continue to pinterest/i })).not.toBeInTheDocument();
  });

  it("hides the result behind a Pinterest share and reveals it after a real trip away", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    fetchMock.mockImplementation(async (url: string) => {
      const body = String(url).includes("/api/translate")
        ? { ok: true, result: "Most splendid greetings" }
        : String(url).includes("/share-unlock/start")
          ? { ok: true, token: "tok_abcdefghijklmnop" }
          : String(url).includes("/share-unlock/confirm")
            ? { ok: true, outcome: "CONFIRMED", unlocked: true }
            : { ok: false };
      return { ok: body.ok, json: async () => body };
    });
    const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);
    openSpy.mockClear();
    render(
      <ToastProvider>
        <TranslatorCard
          translator={translator}
          shareGate={{ enabled: true, freeResults: 1, passHours: 4 }}
        />
      </ToastProvider>,
    );

    const input = screen.getByRole("textbox", { name: /input/i });
    await user.type(input, "hello");
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Most splendid greetings"));

    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    const share = await screen.findByRole("button", { name: /reveal|unblur|feed the hamster|pin it/i });
    expect(screen.getByLabelText("Output text", { selector: "textarea" })).not.toHaveValue("Most splendid greetings");

    await user.click(share);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(String(openSpy.mock.calls[0][0])).toContain("utm_medium%3Duser_share");

    // Back after 2 seconds: still locked.
    vi.advanceTimersByTime(2_000);
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByText(/save the pin on pinterest/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /open pinterest again/i })).toBeInTheDocument();

    // Gone for 20 seconds: revealed.
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(20_000);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Most splendid greetings"));
    vi.useRealTimers();
  });

  it("uses the phone share sheet, and a cancelled sheet leaves the result locked", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string) => {
      const body = String(url).includes("/api/translate")
        ? { ok: true, result: "Most splendid greetings" }
        : String(url).includes("/share-unlock/start")
          ? { ok: true, token: "1796252228877.fjyKFbCohwr7F2BqXGhKZrI0" }
          : { ok: true };
      return { ok: true, json: async () => body };
    });
    const share = vi.fn().mockRejectedValue(new DOMException("cancelled", "AbortError"));
    Object.assign(navigator, { share });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) =>
        ({ matches: query.includes("coarse"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }) as unknown as MediaQueryList,
    });
    const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);
    openSpy.mockClear();
    render(
      <ToastProvider>
        <TranslatorCard translator={translator} shareGate={{ enabled: true, freeResults: 1, passHours: 4 }} />
      </ToastProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: /input/i }), "hello");
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Most splendid greetings"));
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await user.click(await screen.findByRole("button", { name: /reveal|unblur|feed the hamster|pin it/i }));

    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0][0].url).toContain("utm_medium=user_share");
    expect(openSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: /reveal|unblur|feed the hamster|pin it/i })).toBeEnabled());
    expect(screen.getByLabelText("Output text")).not.toHaveValue("Most splendid greetings");
    Object.assign(navigator, { share: undefined });
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: undefined });
  });

  it("on a phone, Share translator opens the share sheet with this page's link instead of a blank Pinterest tab", async () => {
    const user = userEvent.setup();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) =>
        ({ matches: query.includes("coarse"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }) as unknown as MediaQueryList,
    });
    const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);
    openSpy.mockClear();
    fetchMock.mockImplementation(async () => ({ ok: true, json: async () => ({ ok: true, result: "Hi" }) }));
    render(
      <ToastProvider>
        <TranslatorCard translator={translator} />
      </ToastProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: /input/i }), "hello");
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Hi"));
    await user.click(screen.getAllByRole("button", { name: /share translator/i })[0]);

    expect(share).toHaveBeenCalledTimes(1);
    const url = new URL(share.mock.calls[0][0].url);
    expect(url.pathname).toBe(window.location.pathname);
    expect(url.searchParams.get("utm_campaign")).toBe("translator_share");
    expect(openSpy).not.toHaveBeenCalled();
    Object.assign(navigator, { share: undefined });
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: undefined });
  });

  it("counts a share-sheet trip as a share even when iOS reports it as cancelled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    fetchMock.mockImplementation(async (url: string) => {
      const body = String(url).includes("/api/translate")
        ? { ok: true, result: "Most splendid greetings" }
        : String(url).includes("/share-unlock/start")
          ? { ok: true, token: "1796252228877.fjyKFbCohwr7F2BqXGhKZrI0" }
          : String(url).includes("/share-unlock/confirm")
            ? { ok: true, outcome: "CONFIRMED", unlocked: true }
            : { ok: true };
      return { ok: true, json: async () => body };
    });
    const share = vi.fn().mockImplementation(
      () => new Promise((_, reject) => window.setTimeout(() => reject(new DOMException("x", "AbortError")), 9_000)),
    );
    Object.assign(navigator, { share });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) =>
        ({ matches: query.includes("coarse"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }) as unknown as MediaQueryList,
    });
    render(
      <ToastProvider>
        <TranslatorCard translator={translator} shareGate={{ enabled: true, freeResults: 1, passHours: 4 }} />
      </ToastProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: /input/i }), "hello");
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Most splendid greetings"));
    await user.click(screen.getAllByRole("button", { name: /^translate$/i })[0]);
    await user.click(await screen.findByRole("button", { name: /reveal|unblur|feed the hamster|pin it/i }));
    vi.advanceTimersByTime(10_000);
    await waitFor(() => expect(screen.getByLabelText("Output text")).toHaveValue("Most splendid greetings"));
    vi.useRealTimers();
    Object.assign(navigator, { share: undefined });
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: undefined });
  });
});
