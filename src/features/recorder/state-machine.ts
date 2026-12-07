/**
 * Pure recorder state machine.
 *
 * The reducer never reads the clock and never throws. Every time-dependent
 * action carries its own timestamp (`at`) so elapsed-time math is deterministic
 * and simple to test. Illegal actions return the input state's values plus an
 * `error` marker; the status never changes.
 */

import type { ConsentRecord } from "@/domain/types";

import type { RecorderStatus } from "./types";

/** Observable recorder state. */
export interface RecorderState {
  readonly status: RecorderStatus;
  readonly sessionId?: string;
  /** Start of the current active (non-paused) recording segment. */
  readonly startedAt?: number;
  /** Timestamp of the pause that produced the `paused` status. */
  readonly pausedAt?: number;
  /** Active recording time accumulated before the current segment. */
  readonly elapsedMs: number;
  /** Set when an illegal action was attempted. */
  readonly error?: string;
}

/** Actions accepted by `recorderReducer`. */
export type RecorderAction =
  | { readonly type: "CONSENT_GRANTED"; readonly sessionId?: string; readonly at: number }
  | { readonly type: "ARM"; readonly sessionId: string; readonly at: number }
  | { readonly type: "START"; readonly at: number }
  | { readonly type: "PAUSE"; readonly at: number }
  | { readonly type: "RESUME"; readonly at: number }
  | { readonly type: "STOP_REQUEST"; readonly at: number }
  | { readonly type: "STOPPED"; readonly at: number }
  | { readonly type: "FAIL"; readonly message: string; readonly at?: number }
  | { readonly type: "RESET" }
  | {
      readonly type: "RECOVER";
      readonly sessionId: string;
      readonly elapsedMs: number;
      readonly at: number;
    };

/** Fresh state before any session exists. */
export const initialRecorderState: RecorderState = {
  status: "idle",
  elapsedMs: 0,
};

function illegal(state: RecorderState, action: RecorderAction): RecorderState {
  return {
    ...state,
    error: `illegal_transition:${state.status}->${action.type}`,
  };
}

function activeElapsed(state: RecorderState, at: number): number {
  if (state.startedAt === undefined) {
    return state.elapsedMs;
  }
  return state.elapsedMs + Math.max(0, at - state.startedAt);
}

/**
 * Active recording time, including the current segment when recording.
 * Useful for emitting progress without mutating the state machine.
 */
export function currentElapsedMs(state: RecorderState, now: number): number {
  if (state.status === "recording") {
    return activeElapsed(state, now);
  }
  return state.elapsedMs;
}

/** True only when an armed session has a matching, granted consent record. */
export function canRecord(
  state: RecorderState,
  consent: ConsentRecord | null,
): boolean {
  if (state.status !== "armed") {
    return false;
  }
  if (consent === null || !consent.granted) {
    return false;
  }
  if (state.sessionId === undefined) {
    return true;
  }
  return consent.sessionId === state.sessionId;
}

export function recorderReducer(
  state: RecorderState,
  action: RecorderAction,
): RecorderState {
  switch (action.type) {
    case "CONSENT_GRANTED": {
      if (state.status !== "idle") {
        return illegal(state, action);
      }
      return {
        status: "consent_pending",
        sessionId: action.sessionId ?? state.sessionId,
        elapsedMs: 0,
      };
    }

    case "ARM": {
      if (state.status !== "consent_pending") {
        return illegal(state, action);
      }
      return {
        status: "armed",
        sessionId: action.sessionId,
        elapsedMs: 0,
      };
    }

    case "START": {
      if (state.status !== "armed") {
        return illegal(state, action);
      }
      return {
        status: "recording",
        sessionId: state.sessionId,
        startedAt: action.at,
        elapsedMs: 0,
      };
    }

    case "PAUSE": {
      if (state.status !== "recording" || state.startedAt === undefined) {
        return illegal(state, action);
      }
      return {
        ...state,
        status: "paused",
        pausedAt: action.at,
        elapsedMs: activeElapsed(state, action.at),
        error: undefined,
      };
    }

    case "RESUME": {
      if (state.status !== "paused") {
        return illegal(state, action);
      }
      return {
        status: "recording",
        sessionId: state.sessionId,
        startedAt: action.at,
        elapsedMs: state.elapsedMs,
      };
    }

    case "STOP_REQUEST": {
      if (state.status === "recording" && state.startedAt !== undefined) {
        return {
          status: "stopping",
          sessionId: state.sessionId,
          elapsedMs: activeElapsed(state, action.at),
        };
      }
      if (state.status === "paused") {
        return {
          status: "stopping",
          sessionId: state.sessionId,
          elapsedMs: state.elapsedMs,
        };
      }
      return illegal(state, action);
    }

    case "STOPPED": {
      if (state.status !== "stopping") {
        return illegal(state, action);
      }
      return {
        status: "stopped",
        sessionId: state.sessionId,
        elapsedMs: state.elapsedMs,
      };
    }

    case "FAIL": {
      if (state.status === "idle") {
        return illegal(state, action);
      }
      const elapsedMs =
        state.status === "recording" && action.at !== undefined
          ? activeElapsed(state, action.at)
          : state.elapsedMs;
      return {
        status: "error",
        sessionId: state.sessionId,
        elapsedMs,
        error: action.message,
      };
    }

    case "RESET":
      return initialRecorderState;

    case "RECOVER": {
      // Recovery restores a crash-interrupted session into `paused`, never
      // directly into `recording`: the user must opt into resuming.
      if (state.status !== "idle" && state.status !== "error") {
        return illegal(state, action);
      }
      return {
        status: "paused",
        sessionId: action.sessionId,
        pausedAt: action.at,
        elapsedMs: action.elapsedMs,
      };
    }

    default:
      return illegal(state, action);
  }
}
