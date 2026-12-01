import { styleText } from "node:util";
import { agreementOf, DECIDED_BY_CODE } from "../engine/combine.ts";
import type { Finding, RunStats, Severity } from "../engine/types.ts";
import type { VerifyStats } from "../engine/verify.ts";
import { excerpt } from "./excerpt.ts";
import { byElement } from "./group.ts";
import { DEFAULT_PRICE } from "./price.ts";

const COLORS = { error: "red", warn: "yellow", review: "cyan" } as const satisfies Record<Severity, string>;

// A merged finding lists where it occurs. The JSON report has them all; a terminal needs only enough to start.
const SHOWN_PLACES = 8;

const dim = (value: string) => styleText("dim", value);

function measurement(value: Finding["measurements"][string]): string {
  return typeof value === "number" ? value.toFixed(2) : `${value.choice} (${value.probability.toFixed(2)})`;
}

/** Every model's probability for a finding, each under its provider's name, saying which of them did not report it. */
const scores = (f: Finding) => f.models!.map(({ provider, p, severity }) => `${provider} p=${p.toFixed(2)}${severity === null ? " (not reported)" : ""}`).join(", ");

/**
 * One block per element: what it is, each finding about it, and the evidence behind each. `costUsd` is
 * what the run's input tokens cost; without it they are priced as Jev's. `provider` names the model whose
 * measurements a finding shows when one model was asked.
 */
export function stylish(findings: Finding[], stats: RunStats, options: { evidence: boolean; verification?: VerifyStats; costUsd?: number; provider?: string }): string {
  const lines: string[] = [];
  for (const [file, inFile] of Map.groupBy(findings, (f) => f.file)) {
    lines.push("", styleText("underline", file));
    for (const element of byElement(inFile)) {
      lines.push("", `  ${`${element.loc.line}:${element.loc.col}`.padEnd(8)} ${dim(element.snippet ?? "")}`);
      for (const f of element.findings) {
        lines.push(`    ${styleText(COLORS[f.severity], f.severity.padEnd(6))} ${f.message}  ${dim(`${f.ruleId} ${f.models ? scores(f) : `p=${f.p.toFixed(2)}`}`)}`);
        if (f.hint) lines.push(`           ${f.hint}`);
        if (f.compared) {
          const code = excerpt(f.compared.code);
          if (code.length === 1) lines.push(`           ${f.compared.label}: ${dim(code[0]!)}`);
          else lines.push(`           ${f.compared.label}:`, ...code.map((line) => dim(`             ${line}`)));
        }
        if (f.confirmed) lines.push(`           ${styleText("green", "confirmed")}  ${f.confirmed.reason}`);
        if (f.occurrences) {
          const places = f.occurrences.map(({ loc }) => `${loc.line}:${loc.col}`);
          lines.push(dim(`           at ${places.slice(0, SHOWN_PLACES).join(", ")}${places.length > SHOWN_PLACES ? ` and ${places.length - SHOWN_PLACES} more` : ""}`));
        }
        const approved = (f.axe ?? []).filter((a) => a.checksSameThing && a.outcome === "passed");
        if (approved.length > 0) lines.push(`           ${styleText("magenta", "valid but false")}  axe passed ${approved.map((a) => a.rule).join(", ")} on this element`);
        if (!options.evidence) continue;
        const measured = f.models ?? [{ provider: options.provider ?? "jev", measurements: f.measurements }];
        for (const { provider, measurements } of measured) {
          for (const [name, value] of Object.entries(measurements)) lines.push(dim(`           ${provider.padEnd(5)} ${name}: ${measurement(value)}`));
        }
        for (const [name, value] of Object.entries(f.facts)) if (value !== "") lines.push(dim(`           code  ${name}: ${value}`));
      }
    }
  }

  const count = (severity: Severity) => findings.filter((f) => f.severity === severity).length;
  const cost = options.costUsd ?? (stats.inputTokens / 1_000_000) * DEFAULT_PRICE;
  const agreement = agreementOf(findings);
  lines.push(
    "",
    `${count("error")} errors, ${count("warn")} warnings, ${count("review")} to review, on ${byElement(findings).length} elements`,
    dim(
      `${stats.questions} questions, ${stats.cacheHits} cached, ${stats.requests} requests, ${stats.inputTokens} input tokens (~$${cost.toFixed(5)})${stats.unanswered > 0 ? `, ${stats.unanswered} candidates unclassified (cache only)` : ""}${stats.suppressed > 0 ? `, ${stats.suppressed} suppressed in source` : ""}${stats.unchanged > 0 ? `, ${stats.unchanged} candidates skipped as unchanged` : ""}${stats.baselined > 0 ? `, ${stats.baselined} findings already in the baseline` : ""}`,
    ),
  );
  if (agreement) {
    const { [DECIDED_BY_CODE]: decided = 0, ...byModels } = agreement;
    const sets = Object.entries(byModels).sort((a, b) => b[0].split("+").length - a[0].split("+").length);
    const counts = sets.map(([reporters, count]) => `${reporters.includes("+") ? reporters.replaceAll("+", " and ") : `${reporters} only`}: ${count}`);
    lines.push(dim(`reported by ${[...counts, ...(decided > 0 ? [`code, with no model asked: ${decided}`] : [])].join(", ")}`));
  }
  const v = options.verification;
  if (v) {
    lines.push(
      dim(
        `second reader (${v.model}): ${v.confirmed} confirmed, ${v.rejected} rejected and left out${v.unverified > 0 ? `, ${v.unverified} not verified and reported as Jev left them` : ""}${v.cached > 0 ? `, ${v.cached} verdicts from cache` : ""}${v.costUsd > 0 ? ` (~$${v.costUsd.toFixed(2)})` : ""}`,
      ),
    );
  }
  return lines.join("\n");
}
