import type { Provider } from "./provider.ts";
import { idOf, measurementsOf, type RunResult } from "./run.ts";
import type { Classification, Finding, Loc, ModelScore, RunStats } from "./types.ts";

/**
 * More than one decision model can be asked the same questions about the same files (`--provider jev,snap`).
 * Each model is one `run`, and this module joins their findings into one list that says, per finding,
 * which models reported it and what the others scored it.
 *
 * It works on any number of runs and knows nothing about a particular model: a model is added by writing
 * one `Ask` and listing it in `provider.ts`.
 *
 * Why ask two: on two labelled corpora, at Jev's thresholds, a report both Jev and Snap made was right
 * about twice as often as one only Jev made, and a fifth of the right findings were ones only Snap made
 * (findings §35). Agreement orders a list; it does not settle a finding.
 */
export interface ProviderRun {
  provider: Pick<Provider, "id" | "model" | "usdPerMillionInputTokens" | "thresholdsTuned">;
  result: RunResult;
  elapsedMs: number;
}

/**
 * Where a finding is: its `id` and its position. The position tells apart two candidates with the same
 * words in one file, which share an id.
 */
const placeOf = (id: string, loc: Loc) => `${id}\0${loc.line}\0${loc.col}`;

const byPlace = (a: { file: string; loc: Loc }, b: { file: string; loc: Loc }) => a.file.localeCompare(b.file) || a.loc.line - b.loc.line || a.loc.col - b.loc.col;

/**
 * One list from every run. A finding that several models reported appears once, with the message and
 * severity of the first model that reported it, in the order the runs are given. Every finding lists each
 * model that classified its candidate, whether or not that model reported it.
 *
 * A finding that code decided was put to no model, so it lists none: every run holds it, and that is not
 * two models agreeing.
 *
 * A finding merged from a pattern that repeats across a file (`mergePatterns`) is matched by the first
 * place the pattern occurs. When two models report the pattern from different first places, it appears
 * once per model.
 */
export function combine(runs: ProviderRun[], root: string | undefined): Finding[] {
  if (runs.length === 1) return runs[0]!.result.findings;

  const reported = runs.map(({ result }) => new Map(result.findings.map((finding) => [placeOf(finding.id, finding.loc), finding])));
  const classified = runs.map(({ result }) => new Map(result.classifications.map((j) => [placeOf(idOf(j, root), j.candidate.loc), j])));
  const first = new Map<string, Finding>();
  for (const findings of reported) for (const [place, finding] of findings) if (!first.has(place)) first.set(place, finding);

  return [...first]
    .map(([place, finding]) => {
      const models: ModelScore[] = runs.flatMap(({ provider }, i) => {
        const scored: Pick<Finding, "p" | "measurements"> & { severity: ModelScore["severity"] } | undefined = reported[i]!.get(place) ?? scoreOf(classified[i]!.get(place));
        // Absent only in cache-only mode, when this model was never asked about the candidate.
        if (scored === undefined) return [];
        return [{ provider: provider.id, model: provider.model, p: scored.p, severity: scored.severity, measurements: scored.measurements }];
      });
      // A candidate that code decided carries no answers, in any run.
      const asked = models.some(({ measurements }) => Object.keys(measurements).length > 0);
      return asked ? { ...finding, models } : finding;
    })
    .sort(byPlace);
}

function scoreOf(j: Classification | undefined) {
  return j && { p: j.p, severity: j.severity, measurements: measurementsOf(j.answers) };
}

/** The providers that reported a finding, in the order the run named them. Empty when one model was asked. */
export const reportersOf = (finding: Finding): string[] => (finding.models ?? []).filter(({ severity }) => severity !== null).map(({ provider }) => provider);

/** The key `agreementOf` counts a finding under when code decided it and no model was asked. */
export const DECIDED_BY_CODE = "code";

/**
 * How many findings each set of models reported, keyed by their names joined with "+": `{ "jev+snap": 3,
 * "jev": 5, "snap": 1 }`. A finding that code decided without a model is counted under "code". Undefined
 * when one model was asked.
 */
export function agreementOf(findings: Finding[]): { [reporters: string]: number } | undefined {
  if (!findings.some((finding) => finding.models)) return undefined;
  const counts: { [reporters: string]: number } = {};
  for (const finding of findings) {
    const reporters = finding.models ? reportersOf(finding).join("+") : DECIDED_BY_CODE;
    counts[reporters] = (counts[reporters] ?? 0) + 1;
  }
  return counts;
}

/** What the models' runs used between them. */
export function totalOf(runs: ProviderRun[]): RunStats {
  const [{ result: first }] = runs as [ProviderRun, ...ProviderRun[]];
  const total = { ...first.stats };
  for (const { result } of runs.slice(1)) {
    for (const key of ["requests", "questions", "cacheHits", "inputTokens", "unanswered"] as const) total[key] += result.stats[key];
    // Candidates skipped as unchanged are the same for every model. Suppressed and baselined findings are
    // counted per model and overlap, so the largest count is a lower bound on what the combined list left out.
    for (const key of ["suppressed", "unchanged", "baselined"] as const) total[key] = Math.max(total[key], result.stats[key]);
  }
  return total;
}

export const costOf = ({ provider, result }: ProviderRun): number => (result.stats.inputTokens / 1_000_000) * provider.usdPerMillionInputTokens;

/** A candidate no model reported, with what each scored it. */
export interface NearMiss {
  rule: string;
  file: string;
  line: number;
  /** Each model's violation probability, by provider name. */
  p: { [provider: string]: number };
}

/**
 * The candidates that came closest to being reported and were not, highest probability first. They are
 * what a lower threshold would add, and the first place to look when a defect was missed.
 */
export function nearMisses(runs: ProviderRun[], root: string | undefined, limit: number): { total: number; shown: NearMiss[] } {
  const misses = new Map<string, NearMiss>();
  const reportedSomewhere = new Set<string>();
  runs.forEach(({ provider, result }) => {
    for (const j of result.classifications) {
      const place = placeOf(idOf(j, root), j.candidate.loc);
      if (j.severity !== null) {
        reportedSomewhere.add(place);
        continue;
      }
      const miss = misses.get(place) ?? { rule: j.ruleId, file: j.file, line: j.candidate.loc.line, p: {} };
      miss.p[provider.id] = Number(j.p.toFixed(3));
      misses.set(place, miss);
    }
  });
  const unreported = [...misses].filter(([place]) => !reportedSomewhere.has(place)).map(([, miss]) => miss);
  const highest = (miss: NearMiss) => Math.max(...Object.values(miss.p));
  return { total: unreported.length, shown: unreported.sort((a, b) => highest(b) - highest(a)).slice(0, limit) };
}
