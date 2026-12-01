import { agreementOf, reportersOf } from "../engine/combine.ts";
import type { Finding, RunStats } from "../engine/types.ts";
import type { Rejection, VerifyStats } from "../engine/verify.ts";
import type { DebugReport } from "./debug.ts";
import { byElement, type ElementReport } from "./group.ts";

/**
 * For coding agents and CI. Each element lists its findings with the words checked, Jev's
 * measurements, and the facts code established, which is what an agent needs to act without
 * repeating the classification.
 *
 * After `--verify`, each finding the second reader kept carries `confirmed`, and the report lists what the
 * reader rejected and why, so that a rejection can be checked.
 *
 * When more than one decision model was asked, each finding carries `models` (what each made of it) and
 * `reported_by`, the report counts findings per set of models under `agreement`, and the elements that
 * the most models reported come first: on labelled code a finding two models made was right about twice
 * as often as a finding one made (findings §35), so that is where a reader should start. What code decided
 * without a model comes before both, because nothing about it is a probability.
 */
export function json(
  findings: Finding[],
  stats: RunStats,
  extras: { models?: { id: string; model: string }[]; verification?: { stats: VerifyStats; rejected: Rejection[] }; debug?: DebugReport } = {},
): string {
  const { models, verification, debug } = extras;
  const agreement = agreementOf(findings);
  const mostReporters = (element: ElementReport) => Math.max(...element.findings.map((finding) => (finding.models ? reportersOf(finding).length : Infinity)));
  const ordered = agreement ? byElement(findings).toSorted((a, b) => mostReporters(b) - mostReporters(a)) : byElement(findings);
  const elements = ordered.map(({ file, loc, snippet, findings: group }) => ({
    file,
    line: loc.line,
    column: loc.col,
    snippet,
    findings: group.map((finding) => ({
      id: finding.id,
      rule: finding.ruleId,
      severity: finding.severity,
      probability: Number(finding.p.toFixed(3)),
      message: finding.message,
      hint: finding.hint,
      compared: finding.compared,
      confirmed: finding.confirmed,
      checked: finding.checked,
      measurements: finding.measurements,
      ...(finding.models && { reported_by: reportersOf(finding), models: finding.models.map((score) => ({ ...score, p: Number(score.p.toFixed(3)) })) }),
      facts: finding.facts,
      axe: finding.axe,
      occurrences: finding.occurrences?.map(({ loc, snippet, checked }) => ({ line: loc.line, column: loc.col, snippet, checked })),
    })),
  }));
  const rejected = verification?.rejected.map(({ finding, reason }) => ({
    id: finding.id,
    file: finding.file,
    line: finding.loc.line,
    column: finding.loc.col,
    rule: finding.ruleId,
    message: finding.message,
    reason,
  }));
  return JSON.stringify(
    { ...(models && { models }), ...(agreement && { agreement }), elements, stats, ...(verification && { verification: verification.stats, rejected }), ...(debug && { debug }) },
    null,
    2,
  );
}
