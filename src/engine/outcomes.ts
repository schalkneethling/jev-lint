import { DECIDED_BY_CODE } from "./combine.ts";

/**
 * A log of what became of each finding once somebody read the file: the numbers a report alone cannot
 * give. A coding agent settles the findings of a JSON report (`plugin/`), writes what it decided to an
 * outcomes file, and `--record-outcomes` joins that with the report and appends one line per finding to
 * the log. `--outcomes` then says, per set of models and per rule, how often a finding was worth raising.
 *
 * The log is JSON Lines, one `OutcomeRecord` per line, appended and never rewritten. A finding is named
 * by its `id` (its rule, its file and the words classified), so the same finding met again in a later
 * report is the same entry: recording it again with the same outcome adds nothing, and a different
 * outcome adds a line that replaces the earlier one in the summary.
 */

/** What the reader did with a finding. The first two say it was worth raising. */
export const OUTCOMES = {
  fixed: "True and worth raising: the words or the code were changed.",
  left: "True and worth raising: left for a person to decide.",
  suppressed: "True, and deliberately so: switched off in the source with a reason.",
  rejected: "Not true of the code, or true and not worth raising.",
} as const;

export type Outcome = keyof typeof OUTCOMES;

const WORTH_RAISING: Outcome[] = ["fixed", "left"];

export interface OutcomeRecord {
  /** When it was recorded, as an ISO 8601 time. */
  at: string;
  /** Who settled it, in their own words: an agent's model and client, or a person's name. */
  by: string;
  id: string;
  rule: string;
  file: string;
  line: number;
  severity: string;
  message: string;
  /** The providers that reported it, or `["code"]` when code decided it and no model was asked. */
  reported_by: string[];
  /** Each model's violation probability, by provider, the ones that did not report it included. */
  p: { [provider: string]: number };
  outcome: Outcome;
  reason: string;
}

/** The parts of a JSON report (`report/json.ts`) this module reads. It is a file from disk, so nothing is assumed of it. */
interface ReportFinding {
  id: string;
  rule: string;
  severity: string;
  probability: number;
  message: string;
  measurements: { [question: string]: unknown };
  reported_by?: string[];
  models?: { provider: string; p: number }[];
}

interface Listed extends ReportFinding {
  file: string;
  line: number;
}

/** Ids are long. A reader may give the first characters of one, as a report's table shows it. */
const SHORTEST_PREFIX = 8;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a value has every field of a report's finding that this module reads, each of the type it reads it as. */
function isReportFinding(value: unknown): value is ReportFinding {
  if (!isObject(value)) return false;
  const { id, rule, severity, probability, message, measurements, reported_by: reportedBy, models } = value;
  return (
    [id, rule, severity, message].every((text) => typeof text === "string") &&
    typeof probability === "number" &&
    isObject(measurements) &&
    (reportedBy === undefined || (Array.isArray(reportedBy) && reportedBy.every((name) => typeof name === "string"))) &&
    (models === undefined || (Array.isArray(models) && models.every((model) => isObject(model) && typeof model.provider === "string" && typeof model.p === "number")))
  );
}

/**
 * The findings of a report and the model it names first, or one sentence saying why the file is not a
 * report this module can read. Everything read from the report later is checked here.
 */
function readReport(report: unknown): { findings: Listed[]; firstModel: string | undefined } | string {
  const elements = isObject(report) ? report.elements : undefined;
  if (!Array.isArray(elements)) return "The report is not a semantic-lint JSON report: it has no `elements`. Write one with --format json.";
  // A report written before reports named their models has no `models`.
  const models = (report as Record<string, unknown>).models;
  if (models !== undefined && !(Array.isArray(models) && models.every((model) => isObject(model) && typeof model.id === "string"))) {
    return "The report is not a semantic-lint JSON report: its `models` is not a list of the models asked, each with an `id`.";
  }
  const listed: Listed[] = [];
  for (const [index, element] of elements.entries()) {
    const wrong = `The report is not a semantic-lint JSON report: element ${index + 1}`;
    if (!isObject(element) || typeof element.file !== "string" || typeof element.line !== "number" || !Array.isArray(element.findings)) {
      return `${wrong} lacks a \`file\`, a \`line\` or a list of \`findings\`.`;
    }
    for (const finding of element.findings) {
      if (!isReportFinding(finding)) return `${wrong} (${element.file}:${element.line}) holds a finding without the fields a report gives each one.`;
      listed.push({ ...finding, file: element.file, line: element.line });
    }
  }
  return { findings: listed, firstModel: (models as { id: string }[] | undefined)?.[0]?.id };
}

/** Who reported a finding, and what each model scored it, whether one model was asked or several. */
function scoresOf(finding: ReportFinding, firstModel: string | undefined): Pick<OutcomeRecord, "reported_by" | "p"> {
  if (finding.models) return { reported_by: finding.reported_by ?? [], p: Object.fromEntries(finding.models.map(({ provider, p }) => [provider, p])) };
  // No answers means no model was asked: the parser decided it.
  if (Object.keys(finding.measurements).length === 0) return { reported_by: [DECIDED_BY_CODE], p: {} };
  // One model was asked, so it is the first the report names. A report that names none was written before
  // reports named their models, by a run on the default one.
  const provider = firstModel ?? "jev";
  return { reported_by: [provider], p: { [provider]: finding.probability } };
}

/** The latest record for each finding: what the summary counts, and what a new record is compared with. */
export function latestOf(log: OutcomeRecord[]): Map<string, OutcomeRecord> {
  return new Map(log.map((record) => [record.id, record]));
}

export interface Recorded {
  /** The lines to append to the log. Empty when there are problems: an outcomes file is recorded whole or not at all. */
  records: OutcomeRecord[];
  /** Findings the log already holds with the same outcome and reason. */
  unchanged: number;
  /** What is wrong with the outcomes file, each as one sentence. */
  problems: string[];
}

/**
 * Joins a JSON report with what a reader decided about its findings:
 *
 *   { "by": "Fable 5.2 in Claude Code",
 *     "outcomes": [{ "id": "0557839f", "outcome": "fixed", "reason": "The doc said out-of-stock items are included; `listItems` filters on `inStock`." }] }
 *
 * Every finding of the report needs an outcome, here or already in the log, so that a reader cannot leave
 * the awkward ones out. An outcome applies to every finding with its id: two candidates with the same
 * words in one file share one.
 */
export function recordOutcomes(report: unknown, given: unknown, log: OutcomeRecord[], at: string): Recorded {
  const problems: string[] = [];
  const read = readReport(report);
  if (typeof read === "string") return { records: [], unchanged: 0, problems: [read] };
  const { findings, firstModel } = read;

  const { by, outcomes } = (given ?? {}) as { by?: unknown; outcomes?: unknown };
  if (typeof by !== "string" || by.trim() === "") problems.push('The outcomes file needs `by`: who settled the findings, such as "Fable 5.2 in Claude Code".');
  if (!Array.isArray(outcomes)) return { records: [], unchanged: 0, problems: [...problems, "The outcomes file needs `outcomes`: a list of { id, outcome, reason }."] };

  const decided = new Map<string, { outcome: Outcome; reason: string }>();
  // Findings an entry names, valid or not: one whose entry is at fault is reported for that, not as missing.
  const named = new Set<string>();
  for (const entry of outcomes as { id?: unknown; outcome?: unknown; reason?: unknown }[]) {
    const { id, outcome, reason } = entry ?? {};
    if (typeof id !== "string" || id.length < SHORTEST_PREFIX) {
      problems.push(`An outcome's \`id\` must be a finding's id, or at least its first ${SHORTEST_PREFIX} characters: ${JSON.stringify(id)}.`);
      continue;
    }
    const meant = [...new Set(findings.filter((finding) => finding.id.startsWith(id)).map((finding) => finding.id))];
    if (meant.length !== 1) {
      problems.push(meant.length === 0 ? `No finding in the report has an id that starts with "${id}".` : `"${id}" is the start of ${meant.length} ids in the report. Give more of it.`);
      continue;
    }
    named.add(meant[0]!);
    if (typeof outcome !== "string" || !Object.hasOwn(OUTCOMES, outcome)) {
      problems.push(`"${id}" has the outcome ${JSON.stringify(outcome)}. Use one of: ${Object.keys(OUTCOMES).join(", ")}.`);
      continue;
    }
    if (typeof reason !== "string" || reason.trim() === "") {
      problems.push(`"${id}" has no \`reason\`: one sentence naming the code that decided it.`);
      continue;
    }
    if (decided.has(meant[0]!)) problems.push(`"${id}" is given an outcome twice.`);
    decided.set(meant[0]!, { outcome: outcome as Outcome, reason: reason.trim() });
  }

  const known = latestOf(log);
  const records: OutcomeRecord[] = [];
  const written = new Set<string>();
  let unchanged = 0;
  for (const finding of findings) {
    // The first of several findings that share an id stands for them all.
    if (written.has(finding.id)) continue;
    written.add(finding.id);
    const now = decided.get(finding.id);
    const before = known.get(finding.id);
    if (now === undefined) {
      if (before === undefined && !named.has(finding.id)) problems.push(`No outcome for ${finding.id.slice(0, SHORTEST_PREFIX)} (${finding.rule}, ${finding.file}:${finding.line}).`);
      continue;
    }
    if (before && before.outcome === now.outcome && before.reason === now.reason) {
      unchanged++;
      continue;
    }
    records.push({
      at,
      by: typeof by === "string" ? by.trim() : "",
      id: finding.id,
      rule: finding.rule,
      file: finding.file,
      line: finding.line,
      severity: finding.severity,
      message: finding.message,
      ...scoresOf(finding, firstModel),
      ...now,
    });
  }
  return problems.length > 0 ? { records: [], unchanged: 0, problems } : { records, unchanged, problems };
}

/** Whether a line of the log holds every field of a record, each of the type the summary reads it as. */
function isOutcomeRecord(value: unknown): value is OutcomeRecord {
  if (!isObject(value)) return false;
  const { at, by, id, rule, file, line, severity, message, reported_by: reportedBy, p, outcome, reason } = value;
  return (
    [at, by, id, rule, file, severity, message, reason].every((text) => typeof text === "string") &&
    typeof line === "number" &&
    Array.isArray(reportedBy) &&
    reportedBy.every((name) => typeof name === "string") &&
    isObject(p) &&
    Object.values(p).every((probability) => typeof probability === "number") &&
    typeof outcome === "string" &&
    Object.hasOwn(OUTCOMES, outcome)
  );
}

/**
 * Reads a log's text. A line that is not a whole record (a half-written last line, or one a person edited
 * a field out of) is left out and counted, so that the summary never counts a finding with no reader, rule
 * or reason.
 */
export function parseLog(text: string): { log: OutcomeRecord[]; unreadable: number } {
  const log: OutcomeRecord[] = [];
  let unreadable = 0;
  for (const line of text.split("\n").filter((each) => each.trim() !== "")) {
    try {
      const record: unknown = JSON.parse(line);
      if (!isOutcomeRecord(record)) throw new Error("not a record");
      log.push(record);
    } catch {
      unreadable++;
    }
  }
  return { log, unreadable };
}

/** Findings per outcome for one group, and how many of them were worth raising. */
export type Tally = Record<Outcome, number> & { findings: number; worthRaising: number };

export interface Summary {
  /** Findings in the log, each counted once at its latest outcome. */
  total: Tally;
  /** By the models that reported it, in alphabetical order and joined with "+": "jev+snap", "jev", "code". */
  byReporters: { [reporters: string]: Tally };
  byRule: { [rule: string]: Tally };
  /** By who settled it. */
  byReader: { [by: string]: Tally };
}

/**
 * How the findings in a log turned out. "Worth raising" is the panel's measure (true, and a reviewer wants
 * it raised), which here is `fixed` plus `left`. A suppressed finding was true and is not counted: the
 * reader judged that the code should stay as it is.
 */
export function summarise(log: OutcomeRecord[]): Summary {
  const empty = (): Tally => ({ fixed: 0, left: 0, suppressed: 0, rejected: 0, findings: 0, worthRaising: 0 });
  const total = empty();
  // Counted in maps, because a group's name is whatever a reader or a config file wrote: looked up on a
  // plain object, a reader called "constructor" would find the object's own inherited property.
  const byReporters = new Map<string, Tally>();
  const byRule = new Map<string, Tally>();
  const byReader = new Map<string, Tally>();
  const count = (tally: Tally, outcome: Outcome) => {
    tally[outcome]++;
    tally.findings++;
    if (WORTH_RAISING.includes(outcome)) tally.worthRaising++;
  };
  const countIn = (groups: Map<string, Tally>, name: string, outcome: Outcome) => {
    const tally = groups.get(name) ?? empty();
    groups.set(name, tally);
    count(tally, outcome);
  };
  for (const record of latestOf(log).values()) {
    count(total, record.outcome);
    // Sorted: the same two models are one group whichever of them a run named first.
    countIn(byReporters, record.reported_by.toSorted().join("+"), record.outcome);
    countIn(byRule, record.rule, record.outcome);
    countIn(byReader, record.by, record.outcome);
  }
  return { total, byReporters: Object.fromEntries(byReporters), byRule: Object.fromEntries(byRule), byReader: Object.fromEntries(byReader) };
}

/** The summary as a terminal reads it: one table per way of grouping, largest group first. */
export function summaryText(summary: Summary, logFile: string): string {
  if (summary.total.findings === 0) return `No outcomes recorded in ${logFile} yet.`;
  const share = ({ worthRaising, findings }: Tally) => `${worthRaising} of ${findings} (${Math.round((100 * worthRaising) / findings)}%)`;
  const labelOf = (reporters: string) =>
    reporters === DECIDED_BY_CODE ? "code, with no model asked" : reporters.includes("+") ? reporters.replaceAll("+", " and ") : `${reporters} only`;
  const table = (heading: string, groups: [string, Tally][]) => {
    const rows = groups.sort((a, b) => b[1].findings - a[1].findings).map(([name, tally]) => [name, ...(Object.keys(OUTCOMES) as Outcome[]).map((outcome) => String(tally[outcome])), share(tally)]);
    const all = [[heading, ...Object.keys(OUTCOMES), "worth raising"], ...rows];
    const widths = all[0]!.map((_, column) => Math.max(...all.map((row) => row[column]!.length)));
    return all.map((row) => row.map((cell, column) => (column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!))).join("  ")).join("\n");
  };
  return [
    `${summary.total.findings} findings settled in ${logFile}, each counted at its latest outcome. Worth raising: ${share(summary.total)}.`,
    table("reported by", Object.entries(summary.byReporters).map(([reporters, tally]) => [labelOf(reporters), tally])),
    table("rule", Object.entries(summary.byRule)),
    table("settled by", Object.entries(summary.byReader)),
  ].join("\n\n");
}
