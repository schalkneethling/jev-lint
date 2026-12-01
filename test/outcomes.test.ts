import assert from "node:assert/strict";
import { test } from "node:test";
import { latestOf, parseLog, recordOutcomes, summarise, summaryText, type OutcomeRecord } from "../src/engine/outcomes.ts";

// A JSON report as `report/json.ts` writes it, cut down to what the log reads.
const finding = (id: string, rule: string, extra: object) => ({ id, rule, severity: "error", probability: 0.9, message: `${rule} claim`, measurements: { q: 0.9 }, ...extra });
const REPORT = {
  models: [{ id: "jev", model: "jev-1" }, { id: "snap", model: "snap-1" }],
  elements: [
    {
      file: "src/a.ts",
      line: 3,
      findings: [
        finding("aaaaaaaa11111111", "doc", { reported_by: ["jev", "snap"], models: [{ provider: "jev", p: 0.9 }, { provider: "snap", p: 0.95 }] }),
        finding("bbbbbbbb22222222", "name", { reported_by: ["snap"], models: [{ provider: "jev", p: 0.2 }, { provider: "snap", p: 0.85 }] }),
      ],
    },
    { file: "src/a.test.ts", line: 9, findings: [finding("cccccccc33333333", "cannot-fail", { measurements: {} })] },
  ],
};
const ALL = {
  by: "a reader",
  outcomes: [
    { id: "aaaaaaaa", outcome: "fixed", reason: "The doc named a return value the body does not return." },
    { id: "bbbbbbbb22222222", outcome: "rejected", reason: "The write is memoisation." },
    { id: "cccccccc", outcome: "left", reason: "The assertion needs a fixture the task did not cover." },
  ],
};
const AT = "2026-12-01T10:00:00.000Z";

test("an outcomes file is joined with its report: who reported each finding, what each model scored it, and what was decided", () => {
  const { records, problems } = recordOutcomes(REPORT, ALL, [], AT);
  assert.deepEqual(problems, []);
  assert.deepEqual(records[0], {
    at: AT,
    by: "a reader",
    id: "aaaaaaaa11111111",
    rule: "doc",
    file: "src/a.ts",
    line: 3,
    severity: "error",
    message: "doc claim",
    reported_by: ["jev", "snap"],
    p: { jev: 0.9, snap: 0.95 },
    outcome: "fixed",
    reason: "The doc named a return value the body does not return.",
  });
  assert.deepEqual(records.map(({ reported_by, p }) => [reported_by, p]).slice(1), [[["snap"], { jev: 0.2, snap: 0.85 }], [["code"], {}]]);
});

test("a report from one model names that model as the reporter", () => {
  const report = { models: [{ id: "snap", model: "snap-1" }], elements: [{ file: "a.ts", line: 1, findings: [finding("dddddddd44444444", "doc", {})] }] };
  const { records } = recordOutcomes(report, { by: "a reader", outcomes: [{ id: "dddddddd", outcome: "fixed", reason: "r" }] }, [], AT);
  assert.deepEqual([records[0]!.reported_by, records[0]!.p], [["snap"], { snap: 0.9 }]);
});

test("nothing is recorded while a finding has no outcome, or an outcome cannot be read", () => {
  const partial = recordOutcomes(REPORT, { by: "a reader", outcomes: ALL.outcomes.slice(0, 1) }, [], AT);
  assert.deepEqual(partial.records, []);
  assert.deepEqual(partial.problems, ["No outcome for bbbbbbbb (name, src/a.ts:3).", "No outcome for cccccccc (cannot-fail, src/a.test.ts:9)."]);

  const faulty = recordOutcomes(REPORT, { outcomes: [{ id: "aaaaaaaa", outcome: "ignored", reason: "r" }, { id: "bbbbbbbb", outcome: "fixed", reason: " " }, { id: "zzzzzzzz", outcome: "fixed", reason: "r" }, { id: "cc", outcome: "fixed", reason: "r" }] }, [], AT);
  assert.equal(faulty.records.length, 0);
  assert.match(faulty.problems.join("\n"), /needs `by`/);
  assert.match(faulty.problems.join("\n"), /"aaaaaaaa" has the outcome "ignored"\. Use one of: fixed, left, suppressed, rejected\./);
  assert.match(faulty.problems.join("\n"), /"bbbbbbbb" has no `reason`/);
  assert.match(faulty.problems.join("\n"), /No finding in the report has an id that starts with "zzzzzzzz"/);
  assert.match(faulty.problems.join("\n"), /at least its first 8 characters: "cc"/);
  // A finding whose entry is at fault is reported for that, and not as missing too.
  assert.doesNotMatch(faulty.problems.join("\n"), /No outcome for aaaaaaaa/);
  assert.match(faulty.problems.join("\n"), /No outcome for cccccccc/);

  assert.match(recordOutcomes({ stats: {} }, ALL, [], AT).problems[0]!, /not a semantic-lint JSON report/);
});

test("a report with a malformed element or finding is refused in one sentence, and never read further", () => {
  const refused = (report: unknown) => recordOutcomes(report, ALL, [], AT);
  assert.deepEqual(refused({ elements: [{}] }).problems, ["The report is not a semantic-lint JSON report: element 1 lacks a `file`, a `line` or a list of `findings`."]);
  assert.deepEqual(refused({ elements: [null] }).records, []);
  assert.match(refused({ elements: [REPORT.elements[0], { file: "b.ts", line: 4, findings: [{ id: "eeeeeeee55555555" }] }] }).problems[0]!, /element 2 \(b\.ts:4\) holds a finding without the fields/);
  assert.match(refused({ elements: [{ file: "b.ts", line: 4, findings: [finding("eeeeeeee55555555", "doc", { models: [{ provider: "jev" }] })] }] }).problems[0]!, /element 1 \(b\.ts:4\)/);
  assert.match(refused({ elements: [{ file: "b.ts", line: 4, findings: [finding("eeeeeeee55555555", "doc", { measurements: null })] }] }).problems[0]!, /element 1/);

  // The report's own list of models is read when one model was asked, to name who reported a finding.
  const oneModel = [{ file: "b.ts", line: 4, findings: [finding("eeeeeeee55555555", "doc", {})] }];
  const settled = { by: "a reader", outcomes: [{ id: "eeeeeeee", outcome: "fixed", reason: "r" }] };
  for (const models of [{}, "jev", [{}], [{ id: 1 }], null]) {
    assert.deepEqual(recordOutcomes({ models, elements: oneModel }, settled, [], AT), {
      records: [],
      unchanged: 0,
      problems: ["The report is not a semantic-lint JSON report: its `models` is not a list of the models asked, each with an `id`."],
    });
  }
  // A report that names no models was written before reports did, by a run on the default model.
  assert.deepEqual(recordOutcomes({ elements: oneModel }, settled, [], AT).records[0]!.reported_by, ["jev"]);
  assert.deepEqual(recordOutcomes({ models: [], elements: oneModel }, settled, [], AT).records[0]!.reported_by, ["jev"]);
});

test("a finding already in the log needs no new outcome, the same outcome adds nothing, and a new one replaces it", () => {
  const first = recordOutcomes(REPORT, ALL, [], AT).records;

  const none = recordOutcomes(REPORT, { by: "a reader", outcomes: [] }, first, AT);
  assert.deepEqual([none.records.length, none.unchanged, none.problems], [0, 0, []]);

  const same = recordOutcomes(REPORT, ALL, first, AT);
  assert.deepEqual([same.records.length, same.unchanged], [0, 3]);

  const changed = recordOutcomes(REPORT, { by: "another reader", outcomes: [{ id: "bbbbbbbb", outcome: "fixed", reason: "The name promised a read." }] }, first, "2026-12-02T10:00:00.000Z");
  assert.deepEqual(changed.records.map(({ id, outcome, by }) => [id, outcome, by]), [["bbbbbbbb22222222", "fixed", "another reader"]]);
  assert.equal(latestOf([...first, ...changed.records]).get("bbbbbbbb22222222")!.outcome, "fixed");
});

test("the summary counts each finding once at its latest outcome, and fixed and left as worth raising", () => {
  const first = recordOutcomes(REPORT, ALL, [], AT).records;
  const later: OutcomeRecord = { ...first[1]!, outcome: "suppressed", reason: "Deliberate." };
  const summary = summarise([...first, later]);

  assert.deepEqual(summary.total, { fixed: 1, left: 1, suppressed: 1, rejected: 0, findings: 3, worthRaising: 2 });
  assert.deepEqual(Object.keys(summary.byReporters).sort(), ["code", "jev+snap", "snap"]);
  assert.deepEqual(summary.byReporters.snap, { fixed: 0, left: 0, suppressed: 1, rejected: 0, findings: 1, worthRaising: 0 });
  assert.equal(summary.byRule.doc!.worthRaising, 1);
  assert.equal(summary.byReader["a reader"]!.findings, 3);

  const text = summaryText(summary, "log.jsonl");
  assert.match(text, /3 findings settled in log\.jsonl, each counted at its latest outcome\. Worth raising: 2 of 3 \(67%\)\./);
  assert.match(text, /jev and snap +1 +0 +0 +0 +1 of 1 \(100%\)/);
  assert.match(text, /code, with no model asked +0 +1 +0 +0 +1 of 1 \(100%\)/);
  assert.equal(summaryText(summarise([]), "log.jsonl"), "No outcomes recorded in log.jsonl yet.");
});

test("a log is read line by line, and a line that is not a record is left out and counted", () => {
  const [record] = recordOutcomes(REPORT, ALL, [], AT).records;
  const { log, unreadable } = parseLog(`${JSON.stringify(record)}\n\n{"id": "half-written\n{"id":"x","outcome":"unknown","reported_by":[]}\n`);
  assert.deepEqual(log, [record]);
  assert.equal(unreadable, 2);
});

test("a log line that lacks a field, or holds one of the wrong kind, is not counted as a settled finding", () => {
  const [record] = recordOutcomes(REPORT, ALL, [], AT).records;
  const { by: _by, ...noReader } = record!;
  const incomplete = [
    { id: "broken", outcome: "fixed", reported_by: [] },
    noReader,
    { ...record, reported_by: ["jev", 7] },
    { ...record, p: { jev: "high" } },
    { ...record, line: "3" },
    { ...record, reason: null },
    [record],
  ];
  const { log, unreadable } = parseLog([record, ...incomplete].map((line) => JSON.stringify(line)).join("\n"));
  assert.deepEqual(log, [record]);
  assert.equal(unreadable, incomplete.length);
  assert.equal(summarise(log).total.findings, 1);
});

test("the same models are one group whichever was named first, and no reader's name collides with an object's own properties", () => {
  const [both] = recordOutcomes(REPORT, ALL, [], AT).records;
  const reversed: OutcomeRecord = { ...both!, id: "ffffffff66666666", reported_by: ["snap", "jev"], by: "constructor", rule: "__proto__" };
  const summary = summarise([both!, reversed]);

  assert.deepEqual(Object.keys(summary.byReporters), ["jev+snap"]);
  assert.equal(summary.byReporters["jev+snap"]!.findings, 2);
  // The record keeps the order the run named them in.
  assert.deepEqual(reversed.reported_by, ["snap", "jev"]);

  assert.deepEqual(Object.keys(summary.byReader).sort(), ["a reader", "constructor"]);
  assert.deepEqual(Object.entries(summary.byReader).find(([by]) => by === "constructor")![1], { fixed: 1, left: 0, suppressed: 0, rejected: 0, findings: 1, worthRaising: 1 });
  assert.deepEqual(Object.keys(summary.byRule).sort(), ["__proto__", "doc"]);
  assert.match(summaryText(summary, "log.jsonl"), /constructor +1 +0 +0 +0 +1 of 1 \(100%\)/);
});
