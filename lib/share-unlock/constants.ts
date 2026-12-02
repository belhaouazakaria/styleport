/** Shortest time a visitor must be away from the page after tapping share. */
export const SHARE_MIN_AWAY_MS = 8_000;
/** How long a started share stays claimable. */
export const SHARE_MAX_PENDING_MS = 30 * 60_000;
export const SHARE_CHANNELS = ["pin", "sheet"] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];
