import { GrowthCreativeArchetype } from "@prisma/client";

/**
 * Pin design restriction (reversible).
 *
 * ChatGPT-generated image designs underperformed, so on ALL accounts only two
 * designs may be published:
 *   (a) "Gen-Z Editorial" (genz_editorial), and
 *   (b) the automatically generated Translator poster (V1_CONTROL renderer, the
 *       purple share-image poster used for Translator pins).
 * Set GROWTH_PIN_DESIGN_RESTRICTION=off in the runtime environment to restore the
 * previous rotation of AI archetypes. Existing assets and queued Pins are untouched.
 */
export function pinDesignRestrictionEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return (env.GROWTH_PIN_DESIGN_RESTRICTION ?? "on").trim().toLowerCase() !== "off";
}

export const RESTRICTED_ALLOWED_ARCHETYPES: readonly GrowthCreativeArchetype[] = [
  GrowthCreativeArchetype.V1_CONTROL,
];

export function isArchetypeAllowedByDesignPolicy(
  archetype: string,
  env: Record<string, string | undefined> = process.env,
) {
  return !pinDesignRestrictionEnabled(env) ||
    (RESTRICTED_ALLOWED_ARCHETYPES as readonly string[]).includes(archetype);
}

/** Request fragment for automated daily Pin creation (daily fresh job and gap
 * fill). Under the lock only Gen-Z Editorial is selectable, so it is requested
 * explicitly; the archetype is a placeholder that Gen-Z ignores. */
export function dailyPinConceptRequest(env: Record<string, string | undefined> = process.env) {
  return pinDesignRestrictionEnabled(env)
    ? { archetype: GrowthCreativeArchetype.V1_CONTROL, designStyle: "genz_editorial" as const }
    : { archetype: GrowthCreativeArchetype.BEFORE_AFTER };
}
