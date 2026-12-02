# semantic-lint

A spike exploring semantic linting with [Jev](https://docs.typesafe.ai/), TypeSafe's System One model.
It reports problems that depend on what words mean, which pattern-matching linters cannot see:

```
fixtures/html/label-input-type/bad/form.html
  11:7     error  Field "Postal code" asks for a free text value, which suggests type="text", but the input is type="number".  label-input-type p=1.00

fixtures/html/link-text-purpose/bad/generic.html
  6:62     error  Link text "click here" does not describe where the link goes.  link-text-purpose p=0.98
```

HTML (nine rules) and JavaScript/TypeScript (ten rules) are implemented. CSS is probed and catalogued.

Three of the JS/TS rules run by default. The other seven are opt-in: an independent panel of labellers called
fewer than half of their errors and warnings right on code they were not tuned against. See
[Which rules run](#which-rules-run).

- [docs/findings.md](docs/findings.md): what worked, what did not, cost, and the rules of thumb that came out of it.
- [docs/rule-catalog.md](docs/rule-catalog.md): rule ideas with their status.
- [Design doc](https://claude.ai/code/artifact/063b1959-d80e-4620-916a-7c822cebfcb2): what is novel here, the question families, and the decisions taken.

It is for developers and coding agents, run from a command or in CI. A finding therefore carries what
was checked and why it was reported, so the reader can act without repeating the classification. Fixing is out of scope.

```
  10:43    <a href="/blog/1" aria-label="Read more link">Read more</a>
    error  aria-label "Read more link" does not tell this "Read more" control apart from the others; name what it applies to.
           The nearest heading is "Postgres migration".
           jev   visible_text_specific: 0.02
           jev   adds_subject: 0.03
           code  controls_with_same_visible_text: 3
```

## How it works

```
file → parser → rule.select()    small candidates with source locations; code decides what it can
              → rule.questions() atomic Nouls and Choices per candidate, one request each; a question
                                 code knows is moot for this candidate is not asked
              → Jev              probabilities, cached on disk
              → rule.assess()    combines the answers with facts code withheld into one violation probability
              → thresholds       error / warn / review
              → report           findings grouped per element, with evidence
```

Parsers do as much as they can. HTML goes through parse5, from a file or from a page rendered by Playwright.
JSX in a JS or TS file is read into the same element shape, so every HTML rule also runs on React source and
reports `file:line`; anything computed at run time is marked and never classified.
With `--axe`, each finding also says what axe concluded about the same element; when axe passed the form
of something whose meaning fails, the finding is marked **valid but false**. JS and TS go through tree-sitter, where a
language is a grammar plus one query file (`src/code/queries/javascript.scm`); rules read functions,
comments, and tests, never a syntax tree, so another language needs no new rules. Jev is asked only what
is left, and rules that classify the same words share one request.

A rule is one file in `src/rules/html/` or `src/rules/code/`. The contract is in `src/engine/types.ts`.

## Setup

Requires Node 24 or later.

The package is not on npm yet. Until its first release, run it [from a checkout](#from-a-checkout). After
that:

```sh
npm install --save-dev @schalkneethling/semantic-lint
npx semantic-lint path/to/project
```

Linting a URL renders the page in Chromium through Playwright, which the package does not install. When
you need that, add both to the project:

```sh
npm install --save-dev playwright
npx playwright install chromium
```

### API keys

semantic-lint reads its keys from the environment, and holds no secret tooling of its own:

| Variable | Read for | Needed |
| --- | --- | --- |
| `TYPESAFE_API_KEY` | Jev, the default model | Whenever Jev is asked. |
| `SUBQ_API_KEY` | Snap | Only when `snap` is asked. |

A run with `--cache-only` asks no model and needs neither.

We recommend [Varlock](https://varlock.dev) for putting them there. It reads each key from your password
manager when a command starts, so a key is never written to disk, and the file that says where each key
lives (`.env.schema`) holds no secret and can be committed. This repository's own
[.env.schema](.env.schema) is a working example for 1Password. There are two ways to set it up:

| Where `.env.schema` lives | Run | Fits |
| --- | --- | --- |
| In the project | `varlock run -- npx semantic-lint .` | A team that shares the project. |
| In a folder of your own | `varlock run --path ~/.config/semantic-lint -- npx semantic-lint .` | One person, across every project. |

A coding agent and the plugin's hook start the command by its name, so with the second set-up put those
words in a script called `semantic-lint` on your `PATH`.

Anything else that sets the two variables works too: your CI's secrets, or `op run` with an environment
file.

### From a checkout

Requires pnpm, and for this repository's `.env.schema` the 1Password CLI (`op`) with desktop app
integration. Change the `op://` references there to point at your own items.

```sh
pnpm install
pnpm exec varlock load   # confirms the keys resolve
```

`pnpm lint` is the linter under Varlock, and every example below uses it. To run the checkout's linter
from another project, link its launcher once, into any directory on your `PATH`:

```sh
ln -s "$PWD/scripts/with-varlock.ts" ~/.local/bin/semantic-lint
```

[scripts/with-varlock.ts](scripts/with-varlock.ts) starts Varlock pointed at this checkout, so the keys
resolve whichever project the command runs in.

1Password answers only while the machine is unlocked, and a run needs the key only when it starts. For
several live steps in a row, chain them in one process so that one unlock covers them all:

```sh
pnpm exec varlock run -- sh scripts/live-all.sh   # classifies both code corpora, measures recall, lints the demo, runs the fixtures
```

A config file in the project you lint cannot import `@schalkneethling/semantic-lint` until the package
is installed there. Until then, export a plain object from it, which needs no import, or import
`defineConfig` by path from this checkout's `src/index.ts`.

`pnpm build` writes `dist/`, the JavaScript the package ships. Node runs this repository's TypeScript
directly and refuses to for a file inside `node_modules`, so an installed package has to be JavaScript
([findings §36](docs/findings.md)).

## Use

```sh
pnpm lint path/to/project              # every HTML, JS and TS file under a directory
pnpm lint page.html --rule link-text-purpose --rule alt-text-quality
pnpm lint https://example.com          # a rendered page, through Playwright
pnpm lint --axe full-report.json       # every page in an axe-aggregate-reporter report, joined per element
pnpm lint src --format html --output report.html
node src/cli.ts --help                 # every option, in one screen; asks no model, so it runs without Varlock
pnpm lint src --evidence               # show Jev's measurements and code's facts under each finding
pnpm lint src --format json            # for coding agents and CI: elements → findings → checked, measurements, facts
pnpm lint page.html --no-cache
pnpm lint page.html --isolation rule   # batch candidates; less accurate, see findings
pnpm lint path/to/project --changed            # only what overlaps uncommitted changes
pnpm lint path/to/project --since origin/main  # only what changed since the branch left main, as a pull request shows it
pnpm lint path/to/project --since origin/main --format github   # annotations on the pull request, from a GitHub Actions job
pnpm lint path/to/project --experimental       # also run the opt-in rules
pnpm lint path/to/project --min-probability 0.3 # a longer list, for a second reader to confirm
pnpm lint path/to/project --verify             # keep only what a second reader (Sonnet) confirms after reading the file
pnpm lint path/to/project --verify-model haiku # the same with Haiku as the reader, for about a twentieth of the cost
pnpm lint path/to/project --baseline semantic-lint-baseline.json   # only findings the baseline does not record
pnpm lint path/to/project --provider snap                     # ask SubQ's Snap instead of Jev
pnpm lint path/to/project --provider jev,snap                 # ask both, and say which of them made each finding
pnpm lint path/to/project --format json --debug               # add how the run went: per model, timings, near misses
```

Three commands ask no model, so they need no API key and run without Varlock:

```sh
node src/cli.ts --instructions                                            # print what a reader is told to do with each finding
node src/cli.ts --record-outcomes outcomes.json --report report.json      # record what a reader decided about a report's findings
node src/cli.ts --outcomes                                                # how the recorded findings turned out
```

Exit code 1 when any finding is an error.

Jev answers with a probability and cannot say what the code does instead of what the words claim. So a
finding about a function, a comment or a test shows the code the words were compared with, a few lines of
it, under the message. `--verify` goes further: the second reader's reason names the code that decided it.

```
  9:8      function listItems
    error  The documentation of "listItems" says something the function does not do: "Returns every item in the cart, including items that are out of stock."
           The function: return cart.items.filter((item) => item.inStock);
           confirmed  The doc says out-of-stock items are included, but `listItems` filters on `item.inStock`.
```

`path/to/project` need not be this repository. The config file and its ignore globs are read from the first
directory given; changed lines are read from each directory given.

### Which rules run

| Rule | Default | What it reports |
| --- | --- | --- |
| `function-name-matches-body` | opt-in | A `get…`, `is…`, `parse…` or similar function with a side effect its name does not suggest, or one named for an answer that returns none. |
| `test-title-matches-body` | opt-in | A test whose assertions do not check what its title claims. |
| `doc-matches-function` | yes | A comment directly above a function (JSDoc or not) whose summary says something the function does not do. |
| `test-assertions-can-fail` | yes, no Jev | A test that asserts only constants, or whose assertions all sit inside an `if`. |
| `boolean-name-holds-boolean` | yes, no Jev | A variable named `is…`, `has…`, `should…`, `can…`, `was…` or `did…` that plainly holds a string, number, object or array. |
| `comment-describes-code` | opt-in, experimental | A comment that states something the code it heads contradicts. |
| `swallowed-error-justified` | opt-in, experimental | An empty `catch` or `.catch(() => {})` with nothing nearby showing why that is safe. |
| `error-message-matches-guard` | opt-in, experimental | A thrown message that does not match the condition that throws it. |
| `test-title-matches-body-next` | opt-in, experimental | A rewrite of the test rule that reads the enclosing `describe` titles. |
| `doc-matches-function-next` | opt-in, experimental | A rewrite of the doc rule that sends the whole doc comment, its `@param` and `@returns` text included. |

A rule is in the default set when an independent panel of labellers has called its errors and warnings right at
the thresholds it ships with, or when it reports only what the parser decides for certain
([findings §25 and §28](docs/findings.md)).
An opt-in rule joins it the same way.
Three independent rounds on code that no rule was tuned against have not put any rule there
([findings §31 and §32](docs/findings.md)). Pooled over those rounds, the best three rules
(`test-title-matches-body`, its rewrite, and `doc-matches-function-next`) were right on 47 to 48% of their
errors and warnings, and one rule's score swung from 17% to 75% between corpora, so no single round decides
a rule. `doc-matches-function` stays in the default set on 2 of 5. Treat every report as a place to look,
and see [Confirming findings with a second reader](#confirming-findings-with-a-second-reader).
`--experimental` runs them all; `--rule <id>` runs one; a config file can turn any of them on.

### Confirming findings with a second reader

Jev reads a candidate's own words and never the rest of the file, so a finding is a place to look, not a
verdict: on code no rule was tuned against, about three in ten are something a reviewer wants raised. A
model that can read the file settles most of the rest, and `--verify` runs one:

```bash
pnpm lint path/to/project --experimental --verify
```

`--verify` hands each finding, with the source around it, to Claude Code run without a terminal
(`claude --print`, read-only tools, Sonnet; `--verify-model haiku` on its own does the same with Haiku), and reports only the
findings that reader calls true and worth raising, each with its reason. Claude Code must be installed and
signed in. A finding the reader could not answer is still reported, and counted as not verified.

On two corpora with independent panel labels, Jev alone was right on 56 of 159 findings (35%); `--verify` kept 53,
of which 45 were right (85%), and kept 45 of the 56 right ones. `--verify-model haiku` scored the same
on two runs (82 and 86% right) at about a twentieth of the cost. One instruction was added after a first
run on the same corpora, so these are not numbers from unseen data.
[docs/verify-findings.md](docs/verify-findings.md) has how it works, the cautions, and how to hand the
findings to your own coding agent instead.

### Another decision model

`--provider` names the model that answers the rules' questions. The engine reaches a model through one
function (`Ask` in `src/engine/client.ts`), and `src/engine/provider.ts` lists the models that have one:

| Provider | Model | API key read from | Thresholds set against it |
| --- | --- | --- | --- |
| `jev` (default) | `jev-1.14.0` | `TYPESAFE_API_KEY` | yes |
| `snap` | `subq-snap-1.2` | `SUBQ_API_KEY` | no |

```sh
pnpm lint path/to/project --provider snap
```

Both keys are declared in `.env.schema`, and the SubQ key is optional there, so a run on Jev needs only
TypeSafe's.

[SubQ's Decisions API](https://docs.subq.ai/endpoints/decisions-api/) takes the same request as Jev and
answers in the same form, so the rules' questions are sent unchanged (`src/engine/subq.ts`). On the two
labelled corpora, at Jev's thresholds, Snap reported 94 findings to Jev's 180 and an independent panel called 49%
of them right against 36%, while Snap found 46 of the 71 right findings and Jev 59. With Haiku as the second
reader Snap's list was 46 findings, 41 of them right ([findings §34](docs/findings.md)).
Answers are cached per model, and every threshold and every measurement in this repository is Jev's:
a run on another model says so, and its findings are unmeasured until a panel scores them.

To add a model, write a function of type `Ask` and add an entry to `providers`.

### Asking more than one model

Name several providers, separated by commas, and each is asked every question at the same time:

```sh
pnpm lint path/to/project --provider jev,snap
```

A project can make that its default with `providers: ["jev", "snap"]` in its config file; `--provider` on
the command line replaces it. Every model is one run over the same files and rules, and
`src/engine/combine.ts` joins the runs, for any number of models:

```
files ──► run with Jev  ──► findings ─┐
     └──► run with Snap ──► findings ─┴─► combine ──► one list; each finding says who reported it
                                                       and what every model scored it
```

A finding two models make appears once, with the message and severity of the first model named. In the
terminal it reads `jev p=0.75 (not reported), snap p=0.98`; in the JSON report it carries `reported_by`
and `models`, and the findings more models reported come first. A finding that code decided without a
model lists no models, because every run holds it and that is not agreement.

Why ask two: on the two labelled corpora, at Jev's thresholds, what both models reported was right more
than twice as often as what only Jev reported ([findings §35](docs/findings.md)).

| Reported by | Reports | With a panel label | Right | Kept by a Haiku reader | Of those with a label, right |
| --- | --- | --- | --- | --- | --- |
| Jev and Snap | 60 | 56 | 32 (57%) | 37 | 30 of 34 (88%) |
| Jev only | 117 | 101 | 24 (24%) | 27 | 20 of 27 (74%) |
| Snap only | 31 | 2 | 1 | 8 | none labelled |
| Code, with no model asked | 3 | 3 | 1 | 1 | 1 of 1 |

Agreement orders a list and does not settle a finding: 43% of what both models reported was still wrong
before a reader opened the file. The last row is what the parser decided on its own, which every model's
run holds and which is therefore not agreement. The labels for the Snap-only reports of §34 were not kept with the
corpora, so that row cannot be scored again. Every caution of the section above applies here too.

### What a run did: `--debug`

`--debug` adds the details needed to compare one run with another, or for a coding agent to report back
from. In a JSON report they are the `debug` field; with any other format they go to standard error.

| Field | What it holds |
| --- | --- |
| `run` | The targets, the config file read, files found and read, the rules that ran, and the flags in effect. |
| `providers` | Per model: milliseconds taken, cost, requests, questions and cache hits, and per rule how many candidates it classified and reported. |
| `agreement` | Findings per set of models that reported them, such as `{ "jev+snap": 3, "jev": 5 }`. Only when several were asked. |
| `nearMisses` | The candidates no model reported, highest probability first: the total, and the first 25 with each model's probability. |
| `verification` | The second reader's counts and time, when `--verify` was given. |
| `elapsedMs` | The whole run. |

### Changed lines only

`--changed` and `--since <ref>` classify only the candidates whose lines overlap a change. A candidate's
lines are everything its words come from: a comment and the code it heads, a whole function, a whole test.
So a comment is classified again when the code under it changes, which is exactly when it goes stale.
Unchanged files are not read, and untracked files count as changed in full.

### In a coding agent's loop

A finding needs a reader that opens the file, and a coding agent that has just edited the file is one.
[plugin/](plugin) packages that as an [Agent Plugin](https://agent-plugins.org/), a format whose listed
clients include Cursor, VS Code, GitHub Copilot, Codex and Kiro, and the same directory loads in Claude
Code.

```
plugin/
├── plugin.json                              the Agent Plugins manifest
├── skills/semantic-lint-changes/SKILL.md    what the agent does: run, settle each finding, report
├── .claude-plugin/plugin.json               Claude Code's manifest, which names the hook below
└── claude-code/
    ├── hooks.json                           a Stop hook
    └── on-stop.mjs                          lints the changed lines when Claude finishes a turn
```

The skill is the portable part. It has the agent run `semantic-lint . --changed --format json --debug`, settle
every finding by reading the file (`semantic-lint --instructions` prints how), give each one of four outcomes
(fixed, suppressed with a reason, rejected, left for you), end with a table of findings and the run's
debug details, and record each outcome in a log, so that runs on a real project add up
([What became of each finding](#what-became-of-each-finding)).

The Agent Plugins format carries skills and MCP servers and nothing else, so the hook exists for Claude
Code only. When Claude finishes a turn it lints the uncommitted changes and hands Claude the findings it
has not shown in that session. It runs only in a project that has a semantic-lint config file, and exits
quietly when anything is missing, so enabling the plugin does nothing in your other projects. It works
on macOS and Linux, and does nothing on Windows, where it has never been run.

To try it, put the `semantic-lint` command on your `PATH` ([Setup](#setup) has the ways), and then:

```sh
echo 'export default { providers: ["jev", "snap"] };' > semantic-lint.config.mjs   # in the project: opt in, and ask both models
```

```sh
claude --plugin-dir path/to/this/checkout/plugin    # Claude Code; another client loads the same directory its own way
```

Answers are cached in `.semantic-lint-cache/` under the directory the command runs from, which the project
should ignore in git.

### What became of each finding

A report says what was flagged. Whether a finding was worth raising is only known once somebody has read
the file, and the outcome log keeps that:

```
report.json ─┐
             ├─► semantic-lint --record-outcomes ─► semantic-lint-outcomes.jsonl ─► semantic-lint --outcomes
outcomes.json┘   (checks every finding has an outcome)   (one line per finding)   (the summary)
```

The reader, a coding agent following the plugin's skill or a person, writes an outcomes file:

```json
{
  "by": "Fable 5.2 in Claude Code",
  "outcomes": [
    { "id": "0557839f", "outcome": "fixed", "reason": "The doc said out-of-stock items are included; listItems filters on inStock." }
  ]
}
```

| Outcome | Meaning | Counted as worth raising |
| --- | --- | --- |
| `fixed` | True and worth raising: the words or the code were changed. | yes |
| `left` | True and worth raising: left for a person to decide. | yes |
| `suppressed` | True, and deliberately so: switched off in the source with a reason. | no |
| `rejected` | Not true of the code, or true and not worth raising. | no |

`--record-outcomes` joins that file with the report it is about and appends one line per finding to
`semantic-lint-outcomes.jsonl` in the working directory (`--outcomes-log <file>` names another). Each line holds
the finding, who reported it, every model's probability, the outcome and the reason. Nothing is recorded
unless every finding in the report has an outcome, in the file or already in the log, so a reader cannot
leave the awkward ones out. A finding keeps its `id` from run to run, so recording it again with the same
outcome adds nothing, and a different outcome replaces the earlier one in the summary.

`--outcomes` prints the summary, by who reported a finding, by rule and by who settled it
(`--format json` for the same as JSON):

```
18 findings settled in semantic-lint-outcomes.jsonl, each counted at its latest outcome. Worth raising: 9 of 18 (50%).

reported by                fixed  left  suppressed  rejected  worth raising
jev and snap                   4     3           3         3  7 of 13 (54%)
code, with no model asked      1     0           1         1   1 of 3 (33%)
snap only                      0     1           0         1   1 of 2 (50%)
```

Those numbers are made up, to show the shape. The log's outcomes are one reader's, and an agent may
defend code it has just written, so read them beside an independent reader's (`--verify`) before
changing a rule on them.

### Switching a finding off

```ts
// semantic-lint-disable-next-line function-name-matches-body -- pruning stale carts on read is deliberate
function isEmpty(cart) {
  return checkAndPrune(cart);
}

const isLarge = size > 20 ? "large" : ""; // semantic-lint-disable-line

/* semantic-lint-disable comment-describes-code */   // the whole file
```

A directive goes where the finding is reported: above a function's declaration (or its doc comment), above
a comment, above a `try`. Rule ids are separated by commas; with none, every rule is switched off. Text
after ` -- ` is the reason. A directive must open its comment, and one whose rule list cannot be read (ids
separated by spaces, a reason without ` -- `) is ignored. In HTML the same directives go in `<!-- -->`.

### Adopting it on an existing project

```sh
pnpm lint path/to/project --write-baseline path/to/project/semantic-lint-baseline.json   # record today's findings
pnpm lint path/to/project --baseline path/to/project/semantic-lint-baseline.json         # from then on: only new ones
```

A finding is identified by its rule, its file, and the words that were classified, not by its line. Moving
code keeps it in the baseline. Changing the comment, the name, or the body takes it out, because a finding
about words that have changed is a new finding. File paths are relative to the baseline file, so keep it in
the project. `--write-baseline` records a full run and refuses `--changed`, `--since`, `--rule` and
`--cache-only`, which would each record only part of one.

### Config file

`semantic-lint.config.ts` (or `.mts`, `.mjs`, `.js`) in the directory being linted, or `--config <file>`.
Everything in it is optional. [examples/demo](examples/demo) has one that uses four of its five fields.

```ts
// `defineConfig` only adds type checking, and this import needs the package installed in the project.
// Without it, export the object as it is: `export default { ... }`.
import { defineConfig } from "@schalkneethling/semantic-lint";

export default defineConfig({
  // Never linted. Globs are relative to the linted directory.
  ignore: ["vendor/**", "**/*.generated.ts"],

  // Conventions of this codebase, given to Jev as facts by the rules that can use them.
  conventions: ["get* functions may cache their result on the object they are given."],

  // The decision models to ask. Without this, and without `--provider`, Jev alone is asked.
  providers: ["jev", "snap"],

  // Built-in rules: "off", "on" for an opt-in rule, or thresholds of your own.
  rules: {
    "comment-describes-code": "on",
    "test-title-matches-body": { error: 0.97 },
  },

  // Your own rules: one yes/no classification over something the parser already extracts.
  custom: [
    {
      id: "test-title-names-behaviour",
      on: "tests",
      ask: "{title} is the title of an automated test. Does the title name a specific behaviour of the code under test?",
      criteria: { true: "It says what the code does or should do in some situation.", false: 'It names no behaviour: "works", "test 1", or only a function name.' },
      reportWhen: "no",
      message: 'Test title "{title}" does not say what behaviour is being tested.',
    },
  ],
});
```

A custom rule names the fields it asks about in braces, and only those fields are sent.

| `on` | Fields |
| --- | --- |
| `functions` | `name`, `body`, `documentation`, `parameters` |
| `comments` | `comment`, `code` |
| `tests` | `title`, `suite`, `body` |
| `guards` (an `if` that only throws, or `assert(check, "message")`, whose condition is the check negated) | `condition`, `error_message` |
| `catches` (an ignored error) | `code_that_can_fail`, `comment_in_handler`, `comment_above`, `statement_before`, `statement_after` |

`where: { name: /^use[A-Z]/ }` narrows a rule in code before anything is asked. `reportWhen: "no"` reports
when the answer is no. A full rule built with `defineCodeRule` can go in `custom` too; the package exports
it, with `defineRule` for markup and the `noul` and `choice` questions a rule asks.

### A house style is one finding

When five or more functions share a prefix in one run and at least half of them are reported (four of five
`get…` functions mutate their argument), `function-name-matches-body` reports them once per file at review level
and says so: that is a convention to declare under `conventions`, or a habit to change, and not five defects.

```sh
pnpm test        # offline unit tests
pnpm eval        # live: precision and recall per rule against fixtures/, per isolation mode
pnpm typecheck
```

### Measuring a rule

Fixtures written by a rule's author show that a prompt is sound and nothing more. A rule is measured on
code nobody here wrote, by labellers who do not know what the tool concluded:

```sh
pnpm corpus:classify --corpus corpus-code              # live: every rule over the corpus, every classification kept
pnpm panel:draw --round 4 --corpus corpus-code         # a sample without the linter's results, never repeating words an earlier round drew
# hand each items-<n>.json to model labellers with scripts/panel/labeller.md (one Opus, one Fable per chunk)
pnpm panel:score --round 4 --corpus corpus-code        # precision per rule, per labeller and by consensus
pnpm panel:recall --corpus corpus-code                 # how many independently found defects were reported
pnpm panel:gold --corpus corpus-code                   # per rule: do its probabilities rank a real defect above an unflagged candidate?
```

The panel is a faster stand-in for the human label bench, and stricter than it: an item counts as right
only when both labellers say the claim is true and that a reviewer would want it raised.
`node scripts/panel/reselect.ts` scores a change to what a rule selects, or to its thresholds, without
asking Jev anything. `panel:gold` needs no labelling at all: it uses the defects reviewers found by reading
(`scripts/panel/miner.md`, each put to a second reviewer following `verifier.md` and kept unless refuted) as
positives and
everything else they read as negatives, so it can be rerun
after every change to a question.

Where things stand: over three corpora that nothing was tuned against, an independent panel called 56 of 161
errors and warnings right (35%), and no rule that asks Jev reached half. What Jev does reliably is narrow:
15,560 candidates in 1,527 files became 532 reports for about $0.55, and a reader who opens the file settles
those. [Findings §31 and §32](docs/findings.md).

`fixtures/<html|code>/<rule-id>/bad/` holds files in which every candidate should be reported, and `good/` files in
which none should.

## Releasing

Publishing a GitHub release publishes the package to npm through `.github/workflows/publish.yml`, with no
npm token stored. [docs/releasing.md](docs/releasing.md) has the one-time set-up and the steps for each
release, and [docs/repository-controls.md](docs/repository-controls.md) the GitHub settings the repository
is meant to have.
