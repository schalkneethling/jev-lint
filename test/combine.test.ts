import assert from "node:assert/strict";
import { test } from "node:test";
import { noul } from "@typesafe-ai/sdk";
import { agreementOf, classifiedPerRule, combine, costOf, nearMisses, reportersOf, totalOf, type ProviderRun } from "../src/engine/combine.ts";
import { run } from "../src/engine/run.ts";
import { defineCodeRule, type Finding } from "../src/engine/types.ts";
import { debugReport } from "../src/report/debug.ts";
import { json } from "../src/report/json.ts";
import { stylish } from "../src/report/stylish.ts";

// Reports a function at the probability the model gives its name, and `certain` without asking anything.
const named = defineCodeRule({
  id: "named",
  description: "Asks about every function's name.",
  select: (doc) =>
    doc.functions.map((fn) => ({ loc: fn.loc, data: { name: fn.name }, ...(fn.name === "certain" && { decided: { p: 0.9, message: "certain is decided by code" } }) })),
  questions: (ref) => ({ odd: noul(`Is ${ref("name")} odd?`) }),
  assess: ({ odd }, candidate) => ({ p: odd.noul, message: `${String(candidate.data.name)} is odd` }),
});

const FILES = [{ path: "a.ts", source: ["both", "onlyFirst", "onlySecond", "neither", "certain"].map((name) => `export function ${name}() { return 1; }`).join("\n") }];

/** One model's run, answering each function's name with the probability given for it. */
async function runOf(id: string, usdPerMillionInputTokens: number, probabilities: Record<string, number>): Promise<ProviderRun> {
  // However the candidate sits in the state, the state holds exactly one of the function names.
  const ask = async (state: unknown) => {
    const name = Object.keys(probabilities).find((each) => JSON.stringify(state).includes(`"${each}"`))!;
    return { answers: { q0: { type: "noul", noul: probabilities[name]! } }, usage: { input_tokens: 1000 } } as never;
  };
  const result = await run(FILES, { rules: [named], ask, model: `${id}-1`, isolation: "candidate", root: "." });
  return { provider: { id, model: `${id}-1`, usdPerMillionInputTokens, thresholdsTuned: id === "first" }, result, elapsedMs: 12.4 };
}

const runs = async () => [
  await runOf("first", 1, { both: 0.9, onlyFirst: 0.7, onlySecond: 0.2, neither: 0.1 }),
  await runOf("second", 2, { both: 0.5, onlyFirst: 0.3, onlySecond: 0.95, neither: 0.35 }),
];

test("one model's findings are returned as they are, with no models listed", async () => {
  const [first] = await runs();
  assert.deepEqual(combine([first!], "."), first!.result.findings);
  assert.equal(agreementOf(first!.result.findings), undefined);
});

test("a finding two models report appears once, as the first model reported it, with what each made of it", async () => {
  const findings = combine(await runs(), ".");
  const byName = new Map(findings.map((finding) => [String(finding.checked.name), finding]));
  assert.deepEqual([...byName.keys()], ["both", "onlyFirst", "onlySecond", "certain"]);

  const both = byName.get("both")!;
  assert.equal(both.severity, "error");
  assert.equal(both.p, 0.9);
  assert.deepEqual(both.models, [
    { provider: "first", model: "first-1", p: 0.9, severity: "error", measurements: { odd: 0.9 } },
    { provider: "second", model: "second-1", p: 0.5, severity: "review", measurements: { odd: 0.5 } },
  ]);
  assert.deepEqual(reportersOf(both), ["first", "second"]);
});

test("a finding one model reports says what the other scored it", async () => {
  const findings = combine(await runs(), ".");
  const onlySecond = findings.find((finding) => finding.checked.name === "onlySecond")!;
  // The severity is the reporting model's, at the rule's thresholds.
  assert.equal(onlySecond.severity, "error");
  assert.deepEqual(reportersOf(onlySecond), ["second"]);
  assert.deepEqual(onlySecond.models!.map(({ provider, p, severity }) => [provider, p, severity]), [["first", 0.2, null], ["second", 0.95, "error"]]);
});

test("what code decided is not counted as models agreeing", async () => {
  const findings = combine(await runs(), ".");
  const certain = findings.find((finding) => finding.checked.name === "certain")!;
  assert.equal(certain.models, undefined);
  assert.deepEqual(agreementOf(findings), { "first+second": 1, first: 1, second: 1, code: 1 });
});

test("totals add what each model used, and each model's tokens are priced at its own rate", async () => {
  const both = await runs();
  // Four functions are put to each model; the fifth is decided by code.
  assert.equal(totalOf(both).questions, 8);
  assert.equal(totalOf(both).inputTokens, 8000);
  assert.deepEqual(both.map(costOf), [0.004, 0.008]);
});

test("near misses are the candidates no model reported, highest probability first", async () => {
  assert.deepEqual(nearMisses(await runs(), ".", 5), { total: 1, shown: [{ rule: "named", file: "a.ts", line: 4, p: { first: 0.1, second: 0.35 } }] });
});

test("the json report puts what code decided first, then what the most models reported, and says who reported each", async () => {
  const both = await runs();
  const findings = combine(both, ".");
  const report = JSON.parse(json(findings, totalOf(both), { models: both.map(({ provider }) => ({ id: provider.id, model: provider.model })) }));

  assert.deepEqual(report.models, [{ id: "first", model: "first-1" }, { id: "second", model: "second-1" }]);
  assert.deepEqual(report.agreement, { "first+second": 1, first: 1, second: 1, code: 1 });
  const listed = report.elements.map((element: { findings: { checked: { name: string }; reported_by?: string[] }[] }) => [element.findings[0]!.checked.name, element.findings[0]!.reported_by]);
  assert.deepEqual(listed, [["certain", undefined], ["both", ["first", "second"]], ["onlyFirst", ["first"]], ["onlySecond", ["second"]]]);
  assert.equal(report.elements[1].findings[0].id, findings.find((finding) => finding.checked.name === "both")!.id);
});

test("the terminal report shows each model's probability and counts findings per set of models", async () => {
  const both = await runs();
  const text = stylish(combine(both, "."), totalOf(both), { evidence: false, costUsd: 0.012 });
  assert.match(text, /onlySecond is odd.*first p=0\.20 \(not reported\), second p=0\.95/);
  assert.match(text, /reported by first and second: 1, first only: 1, second only: 1, code, with no model asked: 1/);
  assert.match(text, /~\$0\.01200/);
});

test("the debug report says what each model classified and reported, and how the run was set up", async () => {
  const both = await runs();
  const setup = { targets: ["."], config: null, files: { found: 1, read: 1 }, rules: ["named"], isolation: "candidate", changed: null, cacheOnly: false, cache: false, minProbability: null, baseline: null };
  const debug = debugReport(both, combine(both, "."), { run: setup, root: ".", elapsedMs: 40.6 });

  assert.deepEqual(debug.run, setup);
  assert.deepEqual(debug.providers.map(({ id, thresholdsTuned, elapsedMs, costUsd, rules }) => [id, thresholdsTuned, elapsedMs, costUsd, rules]), [
    ["first", true, 12, 0.004, { named: { classified: 5, reported: 3 } }],
    ["second", false, 12, 0.008, { named: { classified: 5, reported: 3 } }],
  ]);
  assert.deepEqual(debug.agreement, { "first+second": 1, first: 1, second: 1, code: 1 });
  assert.equal(debug.nearMisses.total, 1);
  assert.equal(debug.elapsedMs, 41);
});

/** A run that holds the findings given and nothing else, as `combine` reads one. */
const holding = (id: string, findings: Finding[]): ProviderRun => ({
  provider: { id, model: `${id}-1`, usdPerMillionInputTokens: 1, thresholdsTuned: true },
  result: { findings, classifications: [], reported: [], stats: { requests: 0, questions: 0, cacheHits: 0, inputTokens: 0, unanswered: 0, suppressed: 0, unchanged: 0, baselined: 0 } },
  elapsedMs: 1,
});

/** A finding of a rule that merges a repeated pattern, reported from line 1 for the lines given. */
const repeated = (lines: number[]): Finding => ({
  id: "same-words",
  ruleId: "aria-label-justified",
  file: "p.html",
  loc: { line: 1, col: 1 },
  severity: "review",
  p: 0.45,
  message: lines.length > 1 ? `${lines.length} elements in this file: the label repeats the text` : "the label repeats the text",
  pattern: "the label repeats the text",
  checked: { label: "Read more" },
  measurements: { repeats: 0.9 },
  facts: {},
  ...(lines.length > 1 && { occurrences: lines.map((line) => ({ loc: { line, col: 1 }, checked: { label: "Read more" } })) }),
});

test("a repeated pattern lists every place any model found it, and says how many that is", () => {
  const linesOf = (finding: Finding) => finding.occurrences?.map(({ loc }) => loc.line);

  const [apart] = combine([holding("first", [repeated([1, 2])]), holding("second", [repeated([1, 3])])], ".");
  assert.deepEqual(linesOf(apart!), [1, 2, 3]);
  assert.equal(apart!.message, "3 elements in this file: the label repeats the text");

  // One model found it in one place, which is not a merged finding in its run, and the other in two.
  const [single] = combine([holding("first", [repeated([1])]), holding("second", [repeated([1, 3])])], ".");
  assert.deepEqual(linesOf(single!), [1, 3]);
  assert.equal(single!.message, "2 elements in this file: the label repeats the text");

  const [same] = combine([holding("first", [repeated([1, 2])]), holding("second", [repeated([1, 2])])], ".");
  assert.deepEqual(linesOf(same!), [1, 2]);
  assert.equal(same!.message, "2 elements in this file: the label repeats the text");

  const [alone] = combine([holding("first", [repeated([1])]), holding("second", [repeated([1])])], ".");
  assert.equal(alone!.occurrences, undefined);
  assert.equal(alone!.message, "the label repeats the text");
});

test("a rule's candidates are counted once each, also when only one model classified some of them", async () => {
  const [first, second] = await runs();
  // The first model has no answer for anything, as when only the cache answers and it holds none of its answers.
  const silent: ProviderRun = { ...first!, result: { ...first!.result, classifications: [] } };
  assert.deepEqual([...classifiedPerRule([silent, second!], ".")], [["named", 5]]);
  assert.deepEqual([...classifiedPerRule([first!, second!], ".")], [["named", 5]]);
});

test("a rule named like a property every object has is counted like any other", async () => {
  const [first] = await runs();
  const renamed = (rule: string): ProviderRun => ({
    ...first!,
    result: { ...first!.result, classifications: first!.result.classifications.map((j) => ({ ...j, ruleId: rule })), reported: first!.result.reported.map((j) => ({ ...j, ruleId: rule })) },
  });
  const setup = { targets: ["."], config: null, files: { found: 1, read: 1 }, rules: ["constructor"], isolation: "candidate", changed: null, cacheOnly: false, cache: false, minProbability: null, baseline: null };
  for (const rule of ["constructor", "__proto__"]) {
    const debug = debugReport([renamed(rule)], [], { run: setup, root: ".", elapsedMs: 1 });
    assert.deepEqual(Object.entries(debug.providers[0]!.rules), [[rule, { classified: 5, reported: 3 }]]);
  }
});
