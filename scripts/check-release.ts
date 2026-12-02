import { readFileSync } from "node:fs";
import semver from "semver";

/**
 * A GitHub release starts the publish workflow, and three things written by hand must agree before it
 * may publish: the version in package.json, the release's tag, and whether the release is marked as a
 * prerelease. The workflow picks the npm dist-tag from the version, so a release marked stable whose
 * version is a prerelease would otherwise publish to `next` while GitHub shows it as the latest release.
 */

/** The version Fledgling publishes to claim the package name. It holds no code, and it is taken. */
export const PLACEHOLDER_VERSION = "0.0.0";

export interface Manifest {
  version?: unknown;
  private?: unknown;
}

/** Every reason this release must not publish. Empty when it may. */
export function releaseProblems(manifest: Manifest, tag: string, markedPrerelease: boolean): string[] {
  const { version } = manifest;
  const parsed = typeof version === "string" ? semver.parse(version) : null;
  if (typeof version !== "string" || parsed === null) {
    return [`The version in package.json, ${JSON.stringify(version)}, is not a semantic version.`];
  }

  const problems: string[] = [];
  if (manifest.private === true) problems.push("package.json sets private to true, so npm would refuse the package.");
  if (version === PLACEHOLDER_VERSION) {
    problems.push(`The version in package.json is ${PLACEHOLDER_VERSION}, which is the placeholder that claimed the package name. Raise the version first.`);
  }
  if (tag !== `v${version}`) problems.push(`The release tag is ${tag}, but package.json holds version ${version}, so the tag must be v${version}.`);

  // npm publishes the version as semver writes it: without build metadata, so 0.1.0+build.7 and
  // 0.1.0+build.8 would both be 0.1.0, and without a leading v.
  if (parsed.build.length > 0) {
    problems.push(`Version ${version} would be published as ${parsed.version}, because npm drops what follows the +. Release ${parsed.version}.`);
  } else if (parsed.version !== version) {
    problems.push(`The version in package.json is written ${JSON.stringify(version)}; write it as ${parsed.version}, which is what npm would publish.`);
  }

  const isPrerelease = semver.prerelease(version) !== null;
  if (isPrerelease && !markedPrerelease) {
    problems.push(`Version ${version} is a prerelease, but the GitHub release is not marked as a prerelease.`);
  }
  if (!isPrerelease && markedPrerelease) {
    problems.push(`Version ${version} is a stable version, but the GitHub release is marked as a prerelease.`);
  }
  return problems;
}

if (import.meta.main) {
  const tag = process.env["RELEASE_TAG"];
  const marked = process.env["RELEASE_IS_PRERELEASE"];
  if (!tag || (marked !== "true" && marked !== "false")) {
    console.error('Set RELEASE_TAG to the release tag and RELEASE_IS_PRERELEASE to "true" or "false".');
    process.exit(2);
  }

  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Manifest;
  const problems = releaseProblems(manifest, tag, marked === "true");
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log(`Release ${tag} matches package.json.`);
}
