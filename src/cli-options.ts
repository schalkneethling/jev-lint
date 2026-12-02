import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

/**
 * The command's options, the text `--help` prints about them, and the reading of a command line. They are
 * together so that an option cannot be added without a test noticing that the help text leaves it out.
 */
export const OPTIONS = {
  help: { type: "boolean", short: "h", default: false },
  axe: { type: "string" },
  isolation: { type: "string", default: "candidate" },
  rule: { type: "string", multiple: true },
  format: { type: "string", default: "stylish" },
  output: { type: "string" },
  evidence: { type: "boolean", default: false },
  "no-cache": { type: "boolean", default: false },
  "cache-only": { type: "boolean", default: false },
  changed: { type: "boolean", default: false },
  since: { type: "string" },
  config: { type: "string" },
  experimental: { type: "boolean", default: false },
  "min-probability": { type: "string" },
  baseline: { type: "string" },
  "write-baseline": { type: "string" },
  provider: { type: "string" },
  verify: { type: "boolean", default: false },
  "verify-model": { type: "string" },
  debug: { type: "boolean", default: false },
  instructions: { type: "boolean", default: false },
  "record-outcomes": { type: "string" },
  report: { type: "string" },
  outcomes: { type: "boolean", default: false },
  "outcomes-log": { type: "string", default: "semantic-lint-outcomes.jsonl" },
} as const satisfies ParseArgsOptionsConfig;

export const USAGE = [
  "Usage: semantic-lint <file|dir|url>... [options]",
  "       semantic-lint --axe <full-report.json>    lint every page in an axe-aggregate-reporter report and join the results",
  "",
  "  --rule <id>          run only this rule (repeatable)",
  "  --format <name>      stylish (default), json, github (annotations for a GitHub Actions job), html, or html-fragment",
  "  --output <file>      write the report to a file instead of stdout",
  "  --evidence           stylish: show Jev's measurements and code's facts under each finding",
  "  --isolation <mode>   candidate (default), rule, or file",
  "  --changed            classify only what overlaps uncommitted changes (and untracked files)",
  "  --since <ref>        classify only what changed since the branch left <ref>, as a pull request shows it",
  "  --baseline <file>    leave out findings this baseline file already records",
  "  --write-baseline <file>  record every current finding as the baseline, then exit 0",
  "  --experimental       also run the opt-in rules: those an independent panel called right less than half the time",
  "  --min-probability <p>  also report, for review, everything at this probability or above: a longer list for a second reader to confirm",
  "  --verify             have a second reader open each reported file and keep only the findings it confirms; runs Claude Code (`claude`), which must be installed and signed in",
  "  --verify-model <name>  the same, with the reader you name: sonnet (what --verify uses) or haiku, which scored as well for far less",
  "  --provider <names>   the decision model that answers the rules' questions: jev (default) or snap, SubQ's Snap.",
  "                       Name several, separated by commas (jev,snap), to ask each and report which of them made each finding.",
  "                       Without it, `providers` in the config file decides",
  "  --instructions       print what a reader is told to do with each finding (what --verify sends), then exit",
  "",
  "       semantic-lint --record-outcomes <outcomes.json> --report <report.json>   record what a reader decided about a report's findings",
  "       semantic-lint --outcomes                  how the recorded findings turned out, per set of models and per rule (--format json for JSON)",
  "",
  "  --outcomes-log <file>  the log both of those use; by default semantic-lint-outcomes.jsonl in the working directory",
  "  --debug              add how the run was set up, what each model did and how long it took, and what came close to being",
  "                       reported: the `debug` field of a json report, and standard error for any other format",
  "  --config <file>      config file; by default semantic-lint.config.ts (or .mts, .mjs, .js) in the first directory given",
  "  --no-cache           ask Jev again even for unchanged input",
  "  --cache-only         never call Jev; classify only what the cache can answer (needs no API key)",
  "  -h, --help           print this text, then exit",
].join("\n");

/** The codes `parseArgs` puts on the errors it throws for a mistake in the command line. */
const isMistakeInArgs = (error: unknown): error is TypeError & { code: string } =>
  error instanceof TypeError && "code" in error && typeof error.code === "string" && error.code.startsWith("ERR_PARSE_ARGS_");

/**
 * Reads a command line. A mistake in it comes back as one sentence to print, not as a thrown error, so the
 * command can end with a message a person can act on.
 *
 * It reads the arguments twice. The first reading accepts anything, which is how it finds `--help` beside
 * a mistake, and names every unknown option at once. `parseArgs` on its own stops at the first one, and
 * its message goes on to explain positional arguments. The second reading is the strict one, and what it
 * still refuses is an option given a value it does not take, or missing the value it needs.
 */
export function readArgs(args: string[]) {
  const lenient = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true });
  // In `--rule --help` the first reading takes `--help` as the rule's name, because `--rule` needs a value
  // and that is the next word. The person asked for help, so a help flag in the place of a missing value
  // counts. A value given with `=`, as in `--output=--help`, was meant as the value.
  const helpAsValue = lenient.tokens.some((token) => token.kind === "option" && token.inlineValue === false && (token.value === "--help" || token.value === "-h"));
  if (lenient.values.help === true || helpAsValue) return { kind: "help" } as const;

  const unknown = lenient.tokens.flatMap((token) => (token.kind === "option" && !Object.hasOwn(OPTIONS, token.name) ? [token.rawName] : []));
  if (unknown.length > 0) {
    const named = [...new Set(unknown)];
    return { kind: "mistake", message: `Unknown option${named.length === 1 ? "" : "s"}: ${named.join(", ")}.` } as const;
  }

  try {
    return { kind: "run", ...parseArgs({ args, options: OPTIONS, allowPositionals: true }) } as const;
  } catch (error) {
    if (isMistakeInArgs(error)) return { kind: "mistake", message: error.message } as const;
    throw error;
  }
}
