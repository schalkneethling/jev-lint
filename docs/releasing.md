# Releasing

Publishing a GitHub release publishes the package to npm. No npm token is stored anywhere: npm trusts
the workflow file [`publish.yml`](../.github/workflows/publish.yml) in this repository, which is called
trusted publishing, and each published version carries a signed record of the commit and workflow that
built it.

```
you publish a GitHub release (tag v0.1.0)
        │
        ▼
  test job      the tag, package.json and the prerelease setting agree; types, tests, package check
        │
        ▼
  build job     pnpm pack builds dist/ and makes one tarball, passed on as an artifact
        │
        ▼
  publish job   runs no code from the repository; publishes that tarball to npm
                a stable version goes to the latest tag, a prerelease to the next tag
```

Only the publish job may ask npm for an identity, and it runs in the `publish` environment.

The steps follow the skills `npm-trusted-publishing-github-workflow` and `release-with-confidence` from
[Calavera](https://calavera.schalkneethling.com/). Every step that changes something other people can
see is yours to run: nothing here publishes by itself.

## One-time set-up

Do these once, in this order, after the pull request that added this file is merged.

### 1. Apply the repository controls

[`docs/repository-controls.md`](repository-controls.md) describes them. Read the plan, then apply it:

```sh
pnpm repo:controls:check
pnpm repo:controls:apply
```

Three things to know before applying:

- The ruleset this creates for `main` requires CodeQL results, so a pull request cannot merge until
  CodeQL has scanned it. The first scan starts when the controls turn CodeQL on.
- The ruleset also requires the `Test` check, which is the job in
  [`ci.yml`](../.github/workflows/ci.yml), and requires the branch to be up to date with `main`. A pull
  request that falls behind `main` must be updated, and pass `Test` again, before it can merge.
- Applying needs the workflow files to be on `main` already. Until then GitHub does not detect the
  `actions` language, and the check reports CodeQL as blocked.

To require another check, add the exact name it reports on a pull request to `requiredChecks` in
`calavera.config.json`, run `pnpm dlx create-project-calavera@7.0.1 apply`, commit the result, and
apply the controls again. A name that no check reports blocks every merge.

### 2. Create the `publish` environment

In **Settings → Environments**, create an environment named `publish`. Then:

- Under **Deployment branches and tags**, choose **Selected branches and tags** and add a **tag** rule
  `v*`. The publish workflow starts from a release, so it runs on the tag, not on `main`, and a branch
  rule would refuse it.
- Untick **Allow administrators to bypass configured protection rules**.
- Optional: add yourself as a required reviewer. The publish job then waits for your approval after the
  build, which is a second look before anything reaches npm.

This is the reason `calavera.config.json` leaves out Calavera's `releaseEnvironment` option: it allows
branches only, and this workflow deploys from a tag.

### 3. Claim the package name on npm

npm can only trust a workflow for a package that exists, so the name is claimed first with an empty
placeholder, version `0.0.0`. [Fledgling](https://github.com/dmno-dev/fledgling), pinned in
`devDependencies`, claims the name and sets up the trusted publisher in one step. It needs npm 11.15.0
or newer, `npm login`, and your two-factor code.

Read the plan:

```sh
pnpm exec fledgling add @schalkneethling/semantic-lint --dry-run --repo schalkneethling/semantic-lint --workflow publish.yml --env publish --publish --placeholder-version 0.0.0
```

Then apply it. This publishes the placeholder, which cannot be undone:

```sh
pnpm exec fledgling add @schalkneethling/semantic-lint --yes --repo schalkneethling/semantic-lint --workflow publish.yml --env publish --publish --placeholder-version 0.0.0
```

Check what npm recorded:

```sh
npm trust list @schalkneethling/semantic-lint
```

On npmjs.com, in the package's settings, also choose **Require two-factor authentication and disallow
tokens**.

**The first real release must be a stable version**, such as `0.1.0`. The placeholder sits on the
`latest` tag, which is what `npm install` resolves, and a prerelease would go to `next` and leave the
empty placeholder as the default install. Follow the claim with that release promptly: npm treats a
name held by a package with no function as squatting.

## Each release

One step at a time. If a step fails or prints something unexpected, stop, fix it, and start again from
step 2 on the resulting commit.

### 1. Raise the version

Change `version` in `package.json` in a pull request, and merge it.

### 2. Rehearse on the exact commit

```sh
git switch main
git pull --ff-only origin main
git status --short --branch
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
pnpm run package:check
pnpm run workflow:check
```

Expect a clean worktree, `main` equal to `origin/main`, and every command passing. Note the commit.

### 3. Confirm the version is free

```sh
npm view @schalkneethling/semantic-lint@0.1.0 version
```

Expect an `E404` error that says no match was found for the version. Any other error is a registry
problem, not a free version.

### 4. Draft the release, check it, then publish it

```sh
gh release create v0.1.0 --draft --target <the commit from step 2> --title "semantic-lint 0.1.0" --generate-notes
gh release view v0.1.0 --json name,tagName,isDraft,isPrerelease,targetCommitish,url,body
```

For a prerelease version such as `0.2.0-next.1`, add `--prerelease`. The workflow refuses a release
whose tag, version and prerelease setting disagree.

Publishing the release is the step that cannot be undone. Releases are immutable once the repository
controls are applied, so a published tag cannot be moved or reused.

```sh
gh release edit v0.1.0 --draft=false
```

### 5. Watch the workflow

```sh
gh run list --workflow publish.yml --limit 1
gh run watch <run id> --exit-status
```

If the publish job fails after npm accepted the package, rerun the job: it sees the version on npm and
does nothing. If the code needs a fix, release a new version.

### 6. Check what was published

```sh
npm view @schalkneethling/semantic-lint dist-tags --json
```

Then install the exact version in a scratch project and run it. `--help` needs no API key and prints
every option, which proves the installed package starts:

```sh
npm install --save-dev @schalkneethling/semantic-lint@0.1.0
npx semantic-lint --help
```

The package's page on npmjs.com shows the provenance record: the commit and the workflow run that built
it.
