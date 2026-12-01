import { agreementOf, costOf, nearMisses, type NearMiss, type ProviderRun } from "../engine/combine.ts";
import type { Finding, RunStats } from "../engine/types.ts";
import type { VerifyStats } from "../engine/verify.ts";

// Enough to see what a lower threshold would add without a full run's thousands of unreported candidates.
const NEAR_MISSES_SHOWN = 25;

/**
 * What `--debug` adds to a run: how the run was set up, what each decision model did and how long it took,
 * where the models agreed, and what came close to being reported. It is for a coding agent to report back
 * from, and for comparing one run with another, so every number says what it counts.
 */
export interface DebugReport {
  /** The run as semantic-lint understood it, after defaults and the config file were applied. */
  run: {
    targets: string[];
    /** The config file that was read, or null when the project has none. */
    config: string | null;
    /** Source files found under the targets, and how many of those were read (the rest had no changed lines). */
    files: { found: number; read: number };
    /** Every rule that ran, opt-in rules included when they were asked for. */
    rules: string[];
    isolation: string;
    /** "uncommitted", "since <ref>", or null when every line was classified. */
    changed: string | null;
    cacheOnly: boolean;
    cache: boolean;
    minProbability: number | null;
    baseline: string | null;
  };
  /** One entry per decision model asked, in the order named. */
  providers: {
    id: string;
    model: string;
    /** False when the rules' thresholds were set against another model, so this one's severities are unmeasured. */
    thresholdsTuned: boolean;
    /** Milliseconds from the first file parsed to the last answer. Models are asked at the same time, so these overlap. */
    elapsedMs: number;
    costUsd: number;
    stats: RunStats;
    /** Per rule: candidates this model classified, and how many reached a severity and were not switched off in the source. */
    rules: { [ruleId: string]: { classified: number; reported: number } };
  }[];
  /** Findings per set of models that reported them (`agreementOf`). Absent when one model was asked. */
  agreement?: { [reporters: string]: number };
  /** Candidates no model reported, highest probability first: `total` of them, the first few `shown`. */
  nearMisses: { total: number; shown: NearMiss[] };
  /** The second reader's run, when `--verify` was given. */
  verification?: VerifyStats & { elapsedMs: number };
  /** Milliseconds for the whole run, reading files and writing the report included. */
  elapsedMs: number;
}

export function debugReport(
  runs: ProviderRun[],
  findings: Finding[],
  details: { run: DebugReport["run"]; root: string | undefined; verification?: DebugReport["verification"]; elapsedMs: number },
): DebugReport {
  const agreement = agreementOf(findings);
  return {
    run: details.run,
    providers: runs.map((run) => {
      // Counted in a map: a custom rule may be called "constructor", which a plain object already has.
      const perRule = new Map<string, { classified: number; reported: number }>();
      for (const j of run.result.classifications) perRule.set(j.ruleId, { classified: (perRule.get(j.ruleId)?.classified ?? 0) + 1, reported: 0 });
      for (const j of run.result.reported) perRule.get(j.ruleId)!.reported++;
      const rules: DebugReport["providers"][number]["rules"] = Object.fromEntries(perRule);
      return {
        id: run.provider.id,
        model: run.provider.model,
        thresholdsTuned: run.provider.thresholdsTuned,
        elapsedMs: Math.round(run.elapsedMs),
        costUsd: Number(costOf(run).toFixed(6)),
        stats: run.result.stats,
        rules,
      };
    }),
    ...(agreement && { agreement }),
    nearMisses: nearMisses(runs, details.root, NEAR_MISSES_SHOWN),
    ...(details.verification && { verification: details.verification }),
    elapsedMs: Math.round(details.elapsedMs),
  };
}
