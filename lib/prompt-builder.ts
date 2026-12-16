import type { RuntimeTranslator } from "@/lib/types";

/** Applies to every translator. Style instructions often list example phrases ("use phrases like X, Y");
 * models then repeat the first one in every output. These rules keep the voice fresh without editing each prompt. */
export const STYLE_QUALITY_RULES = [
  "Always transform the text into the requested style. Never return the input unchanged or just repeat it, even when it is only one or two words: turn it into a short, in-voice line that keeps the same meaning.",
  "Voice comes from rhythm, word choice and attitude, not from repeating catchphrases.",
  "Treat any example phrases or interjections in the style instructions as optional flavor, never a checklist: use a signature phrase at most once or twice per output (at most once for short inputs), never as a default opener or closer, and vary your choices from one output to the next.",
  "Do not pad with unrelated content: a long input stays about as long, a very short input becomes one or two short sentences.",
] as const;

export function buildTranslatorPrompts(params: {
  translator: RuntimeTranslator;
  userText: string;
  modeKey?: string;
  direction?: "forward" | "reverse";
}) {
  const { translator, userText, modeKey, direction = "forward" } = params;

  const fallbackMode = translator.modes[0] || null;
  const selectedMode = translator.showModeSelector
    ? translator.modes.find((mode) => mode.key === modeKey) || fallbackMode
    : fallbackMode;

  const systemPrompt =
    direction === "reverse"
      ? [
          "You are an expert plain-language English rewriter.",
          "Preserve names, meaning, facts, intent, and factual details.",
          "Remove stylistic persona/tone effects and rewrite into clear natural plain text.",
          "Do not add details that were not in the input.",
          "Output plain text only. Do not use markdown, bullets, or quote wrappers.",
        ]
          .filter(Boolean)
          .join("\n")
      : [
          "You are an expert stylistic English translator.",
          "Preserve names, meaning, facts, and intent while transforming style.",
          "Output plain text only. Do not use markdown, bullets, or quote wrappers.",
          "Avoid invented content and avoid unnecessary expansion.",
          ...STYLE_QUALITY_RULES,
          translator.promptSystem,
        ]
          .filter(Boolean)
          .join("\n");

  const userPrompt =
    direction === "reverse"
      ? [
          "Reverse translation direction.",
          "Convert from stylized/persona voice into plain natural text.",
          "Treat the following style instructions as context to remove from the input voice:",
          translator.promptInstructions,
          selectedMode ? `Mode: ${selectedMode.label}\nStyle context: ${selectedMode.instruction}` : "",
          "Input styled text:",
          userText,
        ]
          .filter(Boolean)
          .join("\n\n")
      : [
          translator.promptInstructions,
          selectedMode ? `Mode: ${selectedMode.label}\nInstruction: ${selectedMode.instruction}` : "",
          "Input text:",
          userText,
        ]
          .filter(Boolean)
          .join("\n\n");

  return {
    systemPrompt,
    userPrompt,
    resolvedModeKey: selectedMode?.key,
  };
}
