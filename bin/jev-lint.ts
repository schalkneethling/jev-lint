#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

/**
 * The `jev-lint` command, for running the linter on another project from that project's directory, which
 * is how a coding agent runs it (`plugin/`).
 *
 * The decision models' API keys are read at run time by Varlock, as `.env.schema` in this checkout
 * declares, and Varlock looks for that file in the working directory. This starts Varlock pointed at this
 * checkout instead, so the keys resolve wherever the command is run from. A run that asks no model needs
 * no key and skips Varlock, which would otherwise ask 1Password for nothing.
 */
const home = resolve(import.meta.dirname, "..");
const cli = resolve(home, "src/cli.ts");
const args = process.argv.slice(2);
// The flags of `src/cli.ts` under which no model is asked.
const asksNoModel = ["--cache-only", "--instructions", "--record-outcomes", "--outcomes"].some((flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`)));

const [command, argv] = asksNoModel
  ? [process.execPath, [cli, ...args]]
  : [resolve(home, "node_modules/.bin/varlock"), ["run", "--path", home, "--", process.execPath, cli, ...args]];
const { status, signal, error } = spawnSync(command, argv, { stdio: "inherit" });
if (error) {
  console.error(`jev-lint could not start ${command}: ${error.message}`);
  process.exit(2);
}
if (signal) process.kill(process.pid, signal);
process.exit(status ?? 2);
