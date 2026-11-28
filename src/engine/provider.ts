import { createAsk, MODEL, type Ask } from "./client.ts";
import { createSnapAsk, SNAP_MODEL } from "./subq.ts";

/**
 * A decision model the rules' questions can be sent to: one that takes a state and named yes/no and
 * multiple-choice questions, and answers each with a probability. The engine calls `ask` and nothing else,
 * so a model is added by writing one function that returns answers in this form.
 */
export interface Provider {
  /** The name `--provider` takes. */
  id: string;
  /** The exact model version. Part of every cache key, so one model's answers are never read as another's. */
  model: string;
  /** Price of a million input tokens in US dollars, for the cost line of a report. Neither model charges for output. */
  usdPerMillionInputTokens: number;
  /**
   * Whether the rules' thresholds were set against this model. On any other model a probability means
   * something the thresholds were never checked against, and a run says so.
   */
  thresholdsTuned: boolean;
  createAsk(): Ask;
}

export const providers: Provider[] = [
  // https://docs.typesafe.ai/models
  { id: "jev", model: MODEL, usdPerMillionInputTokens: 0.042, thresholdsTuned: true, createAsk },
  // https://docs.subq.ai/using-the-api/models/
  { id: "snap", model: SNAP_MODEL, usdPerMillionInputTokens: 0.04, thresholdsTuned: false, createAsk: () => createSnapAsk() },
];

export const DEFAULT_PROVIDER = providers[0]!;
