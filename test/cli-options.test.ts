import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { test } from "node:test";
import { OPTIONS, readArgs, USAGE } from "../src/cli-options.ts";

test("the help text names every option the command accepts", () => {
  const leftOut = Object.keys(OPTIONS).filter((name) => !new RegExp(`(^|\\s)--${name}(\\s|$)`, "m").test(USAGE));
  assert.deepEqual(leftOut, []);
});

test("--help and -h ask for the help text", () => {
  assert.deepEqual(readArgs(["--help"]), { kind: "help" });
  assert.deepEqual(readArgs(["-h"]), { kind: "help" });
});

test("--help wins over a mistake beside it", () => {
  assert.deepEqual(readArgs(["--nope", "--help"]), { kind: "help" });
});

test("--help wins where an option's value is missing and --help stands in its place", () => {
  assert.deepEqual(readArgs(["--rule", "--help"]), { kind: "help" });
  assert.deepEqual(readArgs(["src", "--output", "-h"]), { kind: "help" });
});

test("--help given as a value with = is the value, and after -- it is a file", () => {
  const asValue = readArgs(["src", "--output=--help"]);
  assert.equal(asValue.kind === "run" && asValue.values.output, "--help");
  const asFile = readArgs(["--", "--help"]);
  assert.deepEqual(asFile.kind === "run" && asFile.positionals, ["--help"]);
});

test("an unknown option is named as it was typed", () => {
  assert.deepEqual(readArgs(["src", "--nope"]), { kind: "mistake", message: "Unknown option: --nope." });
  assert.deepEqual(readArgs(["-x"]), { kind: "mistake", message: "Unknown option: -x." });
  assert.deepEqual(readArgs(["--nope=3"]), { kind: "mistake", message: "Unknown option: --nope." });
});

test("every unknown option is named, each once", () => {
  assert.deepEqual(readArgs(["--nope", "--also-no", "--nope"]), { kind: "mistake", message: "Unknown options: --nope, --also-no." });
});

test("an option missing its value, or given one it does not take, is a mistake and not a thrown error", () => {
  for (const args of [["--rule"], ["--debug=yes", "src"]]) {
    const read = readArgs(args);
    assert.equal(read.kind, "mistake");
  }
});

test("what follows -- is a file, whatever it starts with", () => {
  const read = readArgs(["--", "--nope"]);
  assert.equal(read.kind, "run");
  assert.deepEqual(read.kind === "run" && read.positionals, ["--nope"]);
});

test("a correct command line comes back with its values and the defaults", () => {
  const read = readArgs(["src", "--rule", "a", "--rule", "b", "--changed"]);
  assert.equal(read.kind, "run");
  if (read.kind !== "run") return;
  assert.deepEqual(read.positionals, ["src"]);
  assert.deepEqual(read.values.rule, ["a", "b"]);
  assert.equal(read.values.changed, true);
  assert.equal(read.values.format, "stylish");
});

const cli = resolve(import.meta.dirname, "../src/cli.ts");
const semanticLint = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("the command prints the help text to standard output and exits 0", () => {
  const { status, stdout, stderr } = semanticLint("--help");
  assert.equal(status, 0);
  assert.equal(stdout, `${USAGE}\n`);
  assert.equal(stderr, "");
});

test("the command ends an unknown option with two lines and exit code 2", () => {
  const { status, stdout, stderr } = semanticLint("--nope");
  assert.equal(status, 2);
  assert.equal(stdout, "");
  assert.equal(stderr, "Unknown option: --nope.\nRun semantic-lint --help for the options.\n");
});

test("the command names the values --isolation takes when given another", () => {
  const { status, stderr } = semanticLint("src", "--isolation", "page");
  assert.equal(status, 2);
  assert.match(stderr, /^--isolation takes candidate, rule, file; it was given "page"\.\n/);
});
