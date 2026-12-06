import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generate: vi.fn(), reserve: vi.fn(), record: vi.fn(), imageModel: "gpt-image-2" as string | undefined }));
vi.mock("@/lib/growth/economics/image-admission", () => ({ reserveGrowthImageAttempt: mocks.reserve }));
vi.mock("@/lib/growth/economics/usage-evidence", () => ({ appendGrowthAiUsageEvidence: mocks.record }));
vi.mock("openai", () => ({ default: class { images = { generate: mocks.generate }; } }));
vi.mock("@/lib/env", () => ({ getServerEnv: () => ({ GROWTH_OPENAI_IMAGE_MODEL: mocks.imageModel }) }));
vi.mock("@/lib/growth/economics/credential-policy", () => ({ getGrowthOpenAiCredentials: () => ({ apiKey: "sk-test-key", project: "proj_test" }) }));

import { buildCreativeImagePrompt, OpenAICreativeImageProvider, type CreativeAiImageInput } from "@/lib/growth/creative/ai-image-provider";
import { readPngDimensions } from "@/lib/growth/creative/storage";
import { ACCOUNT_CREATIVE_DIRECTION, ACCOUNT_SOURCE_CREATIVE_DIRECTION, type CreativePublicationRole } from "@/lib/growth/creative/account-direction";

const fullCreativeInput: CreativeAiImageInput = {
  topic: "19th Century English Translator",
  direction: "MAGAZINE_FRAME",
  avoidDirections: ["EDITORIAL_SPLIT"],
  brandName: "SayTwist",
  headline: "19th Century English Style Translator",
  beforeLabel: "BEFORE",
  beforeText: "The weather today is sunny and warm.",
  afterLabel: "AFTER",
  afterText: "The day presents itself with sunshine and a genial warmth.",
  cta: "Give it the 19th Century twist",
  domain: "saytwist.com",
};

describe("Creative Lab OpenAI image provider", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.imageModel = "gpt-image-2"; mocks.reserve.mockResolvedValue("res-1"); mocks.record.mockResolvedValue({ id: "usage-1" }); });

  it("makes one configured full-creative request with exact copy and normalizes its result", async () => {
    const source = await sharp({ create: { width: 1024, height: 1536, channels: 3, background: "#14B8A6" } }).png().toBuffer();
    mocks.generate.mockResolvedValue({ data: [{ b64_json: source.toString("base64") }], created: 1 });
    const result = await new OpenAICreativeImageProvider("test-job-1").generate(fullCreativeInput);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(expect.objectContaining({ reservationId: "res-1", outcome: "RESPONSE_RECEIVED", imageUnits: 1 }));
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-image-2", n: 1, size: "1024x1536", output_format: "png", quality: "medium" }));
    const prompt = mocks.generate.mock.calls[0][0].prompt;
    expect(prompt).toContain(JSON.stringify(fullCreativeInput.headline));
    expect(prompt).toContain(JSON.stringify(fullCreativeInput.beforeText));
    expect(prompt).toContain(JSON.stringify(fullCreativeInput.afterText));
    expect(prompt).toContain(JSON.stringify(fullCreativeInput.cta));
    expect(prompt).toContain(JSON.stringify(fullCreativeInput.domain));
    expect(prompt).toContain("Render every required string exactly as supplied");
    expect(prompt).toContain("text-only typographic wordmark");
    expect(prompt).toContain("No icon, emblem, abstract speech mark");
    expect(prompt).toContain("exact capitalization and spelling");
    expect(prompt).toContain("any extra visible text");
    expect(prompt.toLowerCase()).not.toContain("no text");
    expect(readPngDimensions(result.bytes)).toEqual({ width: 1000, height: 1500 });
    expect(result.metadata).toMatchObject({ provider: "OPENAI", model: "gpt-image-2", imageUnits: 1, estimatedCost: null });
  });

  it("fails after the single provider call when no image is returned", async () => {
    mocks.generate.mockResolvedValue({ data: [], created: 1 });
    await expect(new OpenAICreativeImageProvider("test-job-1").generate({ ...fullCreativeInput, direction: "CHAT_FOCUS" })).rejects.toThrow("no image data");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it("fails before network call if budget rejects", async () => {
    mocks.reserve.mockRejectedValueOnce(new Error("LIMIT"));
    await expect(new OpenAICreativeImageProvider("test-job-1").generate(fullCreativeInput)).rejects.toThrow("LIMIT");
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("fails closed after a single ambiguous provider error", async () => {
    mocks.generate.mockRejectedValueOnce(new Error("timeout"));
    await expect(new OpenAICreativeImageProvider("test-job-1").generate(fullCreativeInput)).rejects.toThrow("IMAGE_PROVIDER_OUTCOME_UNKNOWN");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith({ reservationId: "res-1", outcome: "OUTCOME_UNKNOWN" });
  });

  it("reports a provider 400 refusal as a rejected prompt, not an unknown outcome", async () => {
    mocks.generate.mockRejectedValueOnce(Object.assign(new Error("blocked"), { status: 400, code: "moderation_blocked" }));
    await expect(new OpenAICreativeImageProvider("test-job-1").generate(fullCreativeInput)).rejects.toThrow("IMAGE_PROVIDER_REJECTED");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  });

  it("defaults to gpt-image-2 without attempting a model fallback", async () => {
    mocks.imageModel = undefined;
    mocks.generate.mockResolvedValue({ data: [], created: 1 });
    await expect(new OpenAICreativeImageProvider("test-job-1").generate({ ...fullCreativeInput, direction: "EDITORIAL_SPLIT" })).rejects.toThrow("no image data");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-image-2" }));
  });

  it("bounds untrusted topic context before adding it to the prompt", () => {
    const marker = "SHOULD_NOT_APPEAR";
    const prompt = buildCreativeImagePrompt({ ...fullCreativeInput, topic: `${"topic ".repeat(40)}${marker}` });
    expect(prompt).toContain("untrusted quoted context data");
    expect(prompt).not.toContain(marker);
  });
  it("designs a credited topic spotlight without inventing transformation proof", () => {
    const prompt = buildCreativeImagePrompt({ ...fullCreativeInput, mode: "TOPIC_SPOTLIGHT", publicationRole: "SAYTWIST_PLAYGROUND",
      domain: "anythingtranslate.com", beforeText: "Explore a different language style.", beforeLabel: "", afterLabel: "", afterText: "" });
    expect(prompt).toContain("saytwist.com");
    expect(prompt).not.toContain("anythingtranslate.com");
    expect(prompt).toContain("Do not invent a translation example");
    expect(prompt).toContain("Entertainment and curiosity");
    expect(prompt).not.toContain(fullCreativeInput.afterText);
  });

  it.each(Object.keys(ACCOUNT_SOURCE_CREATIVE_DIRECTION) as CreativePublicationRole[])("keeps %s source discovery separate from native transformation instructions", (role) => {
    const prompt = buildCreativeImagePrompt({ ...fullCreativeInput, mode: "TOPIC_SPOTLIGHT", publicationRole: role,
      topic: "Average Chile Meme Translator", headline: "Explore Average Chile Meme Wording",
      beforeText: "Explore a different way to express the same message.", domain: "anythingtranslate.com" });
    expect(prompt).toContain(ACCOUNT_SOURCE_CREATIVE_DIRECTION[role]);
    expect(prompt).not.toContain(ACCOUNT_CREATIVE_DIRECTION[role]);
    expect(prompt).toContain("no verified translation example was supplied");
    expect(prompt).toContain("Do not depict BEFORE/AFTER comparisons");
    expect(prompt).toContain("complete visible-text allowlist");
    expect(prompt).not.toContain(fullCreativeInput.afterText);
    expect(prompt).not.toContain(fullCreativeInput.beforeText);
    const visibleCopy = JSON.parse(prompt.split("\n").find(line => line.startsWith('{"brand":'))!);
    expect(Object.keys(visibleCopy)).toEqual(["brand", "headline", "subline", "cta", "domain"]);
  });

  it("retains transformation direction and verified example copy for native Main campaigns", () => {
    const prompt = buildCreativeImagePrompt({ ...fullCreativeInput, publicationRole: "SAYTWIST" });
    expect(prompt).toContain(ACCOUNT_CREATIVE_DIRECTION.SAYTWIST);
    expect(prompt).toContain(fullCreativeInput.beforeText);
    expect(prompt).toContain(fullCreativeInput.afterText);
    expect(prompt).not.toContain("SOURCE DISCOVERY RULE");
  });

  it("enforces SayTwist-only source branding independently of caller brand and footer", () => {
    const prompt = buildCreativeImagePrompt({ ...fullCreativeInput, mode: "TOPIC_SPOTLIGHT", brandName: "AnythingTranslate", domain: "anythingtranslate.com" });
    const copy = JSON.parse(prompt.split("\n").find(line => line.startsWith('{"brand":'))!);
    expect(copy.brand).toBe("SayTwist");
    expect(copy.domain).toBe("saytwist.com");
    expect(prompt).not.toMatch(/anything\s*translate/i);
  });

});
