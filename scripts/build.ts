// Builds what the published package holds: `dist/`, the source as JavaScript.
//
//   node scripts/build.ts
//
// Node runs this repository's TypeScript as it is, by stripping the types, and refuses to do that for any
// file inside `node_modules`. An installed package therefore has to be JavaScript. The source uses only
// syntax that can be erased (`erasableSyntaxOnly` in tsconfig.json), so what `tsc` writes is the same
// code with the types removed and each relative `.ts` import path turned into `.js`.
import { execFileSync } from "node:child_process";
import { cpSync, globSync, readFileSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dist = resolve(root, "dist");

// A file deleted from `src/` must not survive in a package built later.
rmSync(dist, { recursive: true, force: true });
// The compiler is started with Node, from the file TypeScript's own package.json names as `tsc`. The
// command a package manager puts in `node_modules/.bin` is a `.cmd` file on Windows, which cannot be
// started this way.
const typescript = resolve(root, "node_modules/typescript");
const { bin } = JSON.parse(readFileSync(resolve(typescript, "package.json"), "utf8")) as { bin: { tsc: string } };
execFileSync(process.execPath, [resolve(typescript, bin.tsc), "-p", "tsconfig.build.json"], { cwd: root, stdio: "inherit" });

// Everything in `src/` that is not TypeScript is read at run time from beside the module that names it
// (a tree-sitter query, the second reader's instructions), so it goes to the same place in `dist/`.
const assets = globSync("**/*", { cwd: resolve(root, "src") }).filter((path) => !path.endsWith(".ts") && statSync(resolve(root, "src", path)).isFile());
for (const path of assets) cpSync(resolve(root, "src", path), resolve(dist, path));
console.log(`Built dist/ with ${assets.length} file${assets.length === 1 ? "" : "s"} copied beside the code: ${assets.join(", ")}`);
