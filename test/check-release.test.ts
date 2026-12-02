import assert from "node:assert/strict";
import { test } from "node:test";
import { releaseProblems } from "../scripts/check-release.ts";

test("a stable version, its tag, and a release not marked as a prerelease may publish", () => {
  assert.deepEqual(releaseProblems({ version: "0.1.0" }, "v0.1.0", false), []);
});

test("a prerelease version, its tag, and a release marked as a prerelease may publish", () => {
  assert.deepEqual(releaseProblems({ version: "0.2.0-next.1" }, "v0.2.0-next.1", true), []);
});

test("a tag that names another version is reported with the tag it should be", () => {
  const [problem, ...rest] = releaseProblems({ version: "0.1.0" }, "v0.1.1", false);
  assert.match(problem!, /release tag is v0\.1\.1.*must be v0\.1\.0/);
  assert.deepEqual(rest, []);
});

test("a tag without the leading v is reported", () => {
  assert.equal(releaseProblems({ version: "0.1.0" }, "0.1.0", false).length, 1);
});

test("a prerelease version on a release marked stable is reported", () => {
  const problems = releaseProblems({ version: "0.2.0-next.1" }, "v0.2.0-next.1", false);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /is a prerelease, but the GitHub release is not marked/);
});

test("a stable version on a release marked as a prerelease is reported", () => {
  const problems = releaseProblems({ version: "0.1.0" }, "v0.1.0", true);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /is a stable version, but the GitHub release is marked/);
});

test("a version with build metadata is refused, and its hyphen does not make it a prerelease", () => {
  const problems = releaseProblems({ version: "0.1.0+build-7" }, "v0.1.0+build-7", false);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /0\.1\.0\+build-7 would be published as 0\.1\.0/);
});

test("a version not written the way npm would publish it is reported with that spelling", () => {
  const problems = releaseProblems({ version: "v0.1.0" }, "vv0.1.0", false);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /write it as 0\.1\.0/);
});

test("the placeholder version is refused", () => {
  const problems = releaseProblems({ version: "0.0.0" }, "v0.0.0", false);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /placeholder/);
});

test("a private package is refused", () => {
  const problems = releaseProblems({ version: "0.1.0", private: true }, "v0.1.0", false);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /private/);
});

test("a version that is not a semantic version is the only problem reported", () => {
  for (const version of ["1.0", "latest", undefined, 1]) {
    const problems = releaseProblems({ version }, "v1.0", false);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /not a semantic version/);
  }
});
