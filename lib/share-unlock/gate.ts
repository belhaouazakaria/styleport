export const GATE_STORAGE_KEY = "saytwist:share-gate";

export interface GateConfig {
  enabled: boolean;
  /** Results shown free before each locked one. */
  freeResults: number;
  passHours: number;
}

export interface GateState {
  /** Free results shown since the last lock. */
  results: number;
  /** No locks before this time (ms epoch) after a confirmed share. */
  passUntil: number;
  /** The result text currently hidden, if any. */
  lockedOutput: string | null;
  /** A started share waiting to be confirmed. */
  pending: { token: string | null; startedAt: number } | null;
}

export const EMPTY_GATE: GateState = { results: 0, passUntil: 0, lockedOutput: null, pending: null };

export function parseGate(raw: string): GateState {
  try {
    const value = JSON.parse(raw) as Partial<GateState>;
    return {
      results: Number.isFinite(value.results) ? Math.max(0, Number(value.results)) : 0,
      passUntil: Number.isFinite(value.passUntil) ? Number(value.passUntil) : 0,
      lockedOutput: typeof value.lockedOutput === "string" ? value.lockedOutput : null,
      pending:
        value.pending && typeof value.pending.startedAt === "number"
          ? { token: typeof value.pending.token === "string" ? value.pending.token : null, startedAt: value.pending.startedAt }
          : null,
    };
  } catch {
    return EMPTY_GATE;
  }
}

/** Counts a new result and locks it when the visitor has used their free ones. */
export function registerResult(state: GateState, config: GateConfig, output: string, now: number): GateState {
  // A stored pass only counts while the current setting still grants passes.
  if (!config.enabled || !output.trim() || (config.passHours > 0 && state.passUntil > now)) {
    return { ...state, lockedOutput: null, pending: null };
  }
  const results = state.results + 1;
  if (results > Math.max(1, config.freeResults)) {
    return { ...state, results: 0, lockedOutput: output, pending: null };
  }
  return { ...state, results, lockedOutput: null, pending: null };
}

export function unlockResult(state: GateState, config: GateConfig, now: number): GateState {
  return {
    ...state,
    lockedOutput: null,
    pending: null,
    passUntil: config.passHours > 0 ? now + config.passHours * 3_600_000 : state.passUntil,
  };
}

export function isLocked(state: GateState, config: GateConfig, output: string): boolean {
  return config.enabled && state.lockedOutput !== null && state.lockedOutput === output && output.trim().length > 0;
}
