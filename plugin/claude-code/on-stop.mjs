#!/usr/bin/env node
// Claude Code's Stop hook for the semantic-lint plugin: when Claude finishes a turn, lint the lines it left
// changed and hand it any finding it has not been shown in this session, so that it settles them before
// the turn ends. Claude Code only; the portable part of the plugin is the skill in `skills/`.
//
// A project opts in by having a semantic-lint config file (an empty one will do). Without one the hook says
// nothing, asks no model and writes nothing into the project: enabling the plugin must not add findings,
// spend API calls, or leave a cache directory, in every project Claude Code is opened in.
//
// The hook never gets in the way: when semantic-lint is not installed, the directory is not a git checkout, a
// key cannot be resolved, or anything else goes wrong, it exits 0 and Claude stops as it would have.
//
// Input and output are those of https://code.claude.com/docs/en/hooks: the Stop input arrives as JSON on
// standard input, and `hookSpecificOutput.additionalContext` on standard output keeps the conversation
// going with that text shown to Claude as hook feedback.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Findings listed in the feedback itself. The report file has them all.
const LISTED = 20;
const CACHED_RUN_MS = 20_000;
// Two cached runs and a live one, each with the time it can take to stop, fit inside the hook's own
// limit in hooks.json (150 seconds), so that this script, and not a timeout, decides what happens when a
// model is slow.
const LIVE_RUN_MS = 90_000;
// How long a run that is out of time gets to stop before it is killed outright.
const GRACE_MS = 2_000;

const allowStop = () => process.exit(0);

// macOS and Linux only. A run that is out of time is stopped together with everything it started, which
// relies on process groups, and Windows has none. The Windows way of stopping a tree of processes has never
// been run against this hook, so until it has, the hook does nothing there: a hook that could leave a run
// asking models after its time is up is worse than no hook.
if (process.platform === "win32") allowStop();

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  allowStop();
}
// Claude is already continuing because of a stop hook. Feedback again here could keep it going for good.
if (input.stop_hook_active) allowStop();

const sessionId = String(input.session_id ?? "session").replace(/[^\w-]/g, "_");
const dataDir = process.env.CLAUDE_PLUGIN_DATA ?? join(tmpdir(), "semantic-lint-plugin");
const reportFile = join(dataDir, `report-${sessionId}.json`);
const seenFile = join(dataDir, `seen-${sessionId}.json`);
mkdirSync(dataDir, { recursive: true });

// What `lint` returns for a run that is out of time and would not stop. Nothing is started beside it.
const STUCK = Symbol("a run that would not stop");

/**
 * Stops a run and everything it started, and says whether they are gone. The command can be a launcher
 * that starts a key manager that starts the linter. Stopping the launcher alone would leave the linter
 * asking models after its time is up, while the fallback run starts beside it.
 */
async function stopTree(child) {
  // The run was started as the leader of its own process group, which a negative id addresses whole.
  const signal = (name) => {
    try {
      return process.kill(-child.pid, name);
    } catch {
      return false;
    }
  };
  // Signal 0 sends nothing, and fails once no process of the group is left.
  const gone = async () => {
    const deadline = Date.now() + GRACE_MS;
    while (signal(0) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
    return !signal(0);
  };
  signal("SIGTERM");
  if (await gone()) return true;
  // A process can ignore the request to stop. It cannot ignore being killed, and that too takes a moment.
  signal("SIGKILL");
  return gone();
}

/**
 * Runs semantic-lint over the uncommitted changes and returns its JSON report, undefined when it could not
 * run or ran out of time, or `STUCK` when it ran out of time and is still running.
 */
function lint(extraArgs, timeout) {
  return new Promise((settle) => {
    const child = spawn("semantic-lint", [".", "--changed", "--format", "json", "--debug", "--output", reportFile, ...extraArgs], {
      cwd: input.cwd,
      stdio: "ignore",
      // The leader of a process group of its own, so that `stopTree` can address all of it.
      detached: true,
    });
    let outOfTime = false;
    const timer = setTimeout(() => {
      outOfTime = true;
      stopTree(child).then((stopped) => settle(stopped ? undefined : STUCK));
    }, timeout);
    child.on("error", () => {
      clearTimeout(timer);
      settle(undefined);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      // A run that is out of time is settled by `stopTree`, once everything it started has stopped.
      if (outOfTime) return;
      // Status 1 is a report that holds an error-level finding. Anything else that is not 0 wrote no report.
      if (status !== 0 && status !== 1) return settle(undefined);
      try {
        settle(JSON.parse(readFileSync(reportFile, "utf8")));
      } catch {
        settle(undefined);
      }
    });
  });
}

// First from the answer cache alone, which needs no API key, asks no model and writes nothing into the
// project. It shows whether the project has opted in and whether anything changed, and it is the whole
// report when every changed candidate has been classified before.
let report = await lint(["--cache-only"], CACHED_RUN_MS);
if (report === undefined || report === STUCK || report.debug.run.config === null || report.debug.run.files.read === 0) allowStop();
// Some changed candidates have no cached answer, so the models are asked. If that fails, what the cache
// answered is still reported.
if (report.stats.unanswered > 0) {
  const live = await lint([], LIVE_RUN_MS);
  if (live === undefined) {
    // The cache is read again because the failed run may have added answers to it before it stopped.
    const cached = await lint(["--cache-only"], CACHED_RUN_MS);
    if (cached !== undefined && cached !== STUCK) report = cached;
  } else if (live !== STUCK) {
    report = live;
  }
  // After a run that would not stop, no other run is started beside it: the first report stands.
}

let seen = [];
try {
  seen = JSON.parse(readFileSync(seenFile, "utf8"));
} catch {
  // Nothing shown yet in this session.
}
const fresh = report.elements.flatMap((element) => element.findings.filter((finding) => !seen.includes(finding.id)).map((finding) => ({ ...finding, file: element.file, line: element.line })));
if (fresh.length === 0) allowStop();
// A finding is shown once per session: settled or rejected, it does not come back on the next turn.
writeFileSync(seenFile, JSON.stringify([...seen, ...fresh.map((finding) => finding.id)]));

const scores = (finding) =>
  finding.models
    ? `reported by ${finding.reported_by.join(" and ")}; ${finding.models.map(({ provider, p }) => `${provider} p=${p}`).join(", ")}`
    : Object.keys(finding.measurements).length > 0
      ? `p=${finding.probability}`
      : "decided by the parser, no model asked";
const listed = fresh.slice(0, LISTED).map((finding, i) => `${i + 1}. [${finding.id.slice(0, 8)}] ${finding.file}:${finding.line} ${finding.rule}: ${finding.message} (${scores(finding)})`);

const context = [
  `semantic-lint classified the source lines with uncommitted changes and reports ${fresh.length} finding${fresh.length === 1 ? "" : "s"} it has not shown in this session.`,
  "Each finding says that words in the code (a name, a comment, a doc block, a test title) claim something the code does not do.",
  "The models behind a finding read only those words and never the rest of the file, so a finding is a place to look and not a verdict.",
  "The semantic-lint-changes skill of this plugin describes how to settle each finding by reading the file, what to report afterwards, and how to record each outcome.",
  `The full report, with the words that were checked and the run's debug details, is at ${reportFile}.`,
  "",
  ...listed,
  ...(fresh.length > LISTED ? [`… and ${fresh.length - LISTED} more in the report.`] : []),
].join("\n");

console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: context } }));
