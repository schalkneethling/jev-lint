#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/**
 * Runs the linter from this checkout with its API keys resolved by Varlock, from any directory:
 *
 *   ln -s "$PWD/scripts/with-varlock.ts" ~/.local/bin/semantic-lint    # once; any directory on your PATH will do
 *   semantic-lint . --changed                                          # then, in any project
 *
 * It is for working on semantic-lint itself, and for trying a change on another project before it is
 * published. The published package holds no secret tooling: its command reads the keys from the
 * environment, and the README recommends Varlock for putting them there.
 *
 * The keys are read at run time by Varlock, as `.env.schema` in this checkout declares, and Varlock looks
 * for that file in the working directory. This starts Varlock pointed at this checkout instead, so the
 * keys resolve wherever the command is run from. A run that asks no model needs no key and skips Varlock,
 * which would otherwise ask 1Password for nothing.
 */
const home = resolve(import.meta.dirname, "..");
const cli = resolve(home, "src/cli.ts");
const args = process.argv.slice(2);
// The flags of `src/cli.ts` under which no model is asked.
const asksNoModel = ["--help", "-h", "--cache-only", "--instructions", "--record-outcomes", "--outcomes"].some((flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`)));

const [command, argv] = asksNoModel
  ? [process.execPath, [cli, ...args]]
  : [resolve(home, "node_modules/.bin/varlock"), ["run", "--path", home, "--", process.execPath, cli, ...args]];
const { status, signal, error } = spawnSync(command, argv, { stdio: "inherit" });
if (error) {
  console.error(`semantic-lint could not start ${command}: ${error.message}`);
  process.exit(2);
}
if (signal) process.kill(process.pid, signal);
process.exit(status ?? 2);
