---
name: fork-release
description: Release the busFred/mt3 fork (X.Y.Z or X.Y.Z-rev.N) from fork-dev through build/fork-release, then follow up with the t3-vscode extension submodule (re-sync, review, package, publish). Use when the owner asks to release, tag or publish the fork or the extension. Not for upstream syncs; use sync-upstream for those.
---

# Fork release

Publishing is outward-facing. Release only the version the owner named, and publish the
extension on the Marketplace only with the version and channel the owner named. On GitHub every
finished change to the extension is released without asking again (owner, 2026-12-29).

Notes are read and written only with `python3 -I ~/.claude/skills/orchestra/scripts/own_list.py`
(here `own_list.py`), never with `bd` directly. First read `own_list.py recall fork-sync-policy`
and the note of the newest release, which `own_list.py memories release-` finds.

## What goes into a release, and when

The owner chose on 2026-12-29: "No waiting times". New features come as soon as they are finished and
every check passes, and each release still needs the owner's yes.

- Repairs and features never share a release. Features wait on a branch of their own.
- A regression the owner reported counts as fixed only with a test that failed before the fix.
- What nobody tried on the kind of computer it is for stays switched off, or the owner is asked first.
- The extension keeps its own rule above.

## Branches and versions

- `fork-dev` is the working branch. `build/fork-release` holds the latest released source and
  must end on the release tag's commit. `main` and `release` mirror upstream only.
- Fork builds are `X.Y.Z-rev.N`, where `X.Y.Z` is the upstream release the fork sits on. Never
  label a release above upstream's latest stable release. Start at `-rev.0` after an upstream
  merge, so a plain `vX.Y.Z` tag always means upstream code.
- Check the tag is free locally and on origin (`git ls-remote origin refs/tags/<tag>`). Helpers
  that fetched upstream may have leaked upstream tags; prune them.

## Before tagging

1. `vp run check` (the release workflow fails on it) and `vp run knip:check` (the release does
   not run it, so nothing else catches it). There is no `vp run typecheck`; `vp run check` covers
   types, lint and format.
2. Run every test file the release changed. When UI text changed, also run the full suites of
   apps/desktop, apps/mobile and apps/mobile-nitro: tests can assert on prefixes of old text.
   Desktop's `browser-secret-native.test.mjs` fails locally without the native helper; it
   passes in CI.
   Always run the packages' own tests, which no app's suite covers:
   `vp run --parallel --concurrency-limit 3 --filter '!t3' --filter '!@t3tools/monorepo' --filter '!@t3tools/web' --filter '!@t3tools/desktop' test`.
   Run the whole web suite too, in halves as the workflow does: in `apps/web`,
   `npx vp test run --shard 1/2` and `2/2`. `check:changed` misses some affected files.
   When a setting was added or its default changed, also run `src/policy` and `replays` in
   `apps/server`: both know every setting by name.
3. Skip the full local server run (about an hour here) unless the owner asked for it: the release
   workflow runs the full suite and publishes nothing if a test fails.
4. Check in the built app what the owner never wants to see broken again:
   `node scripts/check-owner-lines.ts --artifacts-dir <dir>`. Build first; the build steps and the
   memory cap are in [15_testing.md](../../../docs/internals/15_testing.md#the-owners-lines). One
   FAILED line stops the release: look at its picture, then fix the app, or ask the owner whether
   the line changed. [owner-decisions.md](../sync-upstream/references/owner-decisions.md) says how
   the owner wants each of them. Never loosen a check to get a release out.
5. If the extension submodule moved, push its branch first so the gitlink resolves.

## Release

```bash
git push origin <commit>:refs/heads/build/fork-release   # fast-forward only
gh workflow enable release.yml -R busFred/mt3
gh workflow enable release-desktop.yml -R busFred/mt3
git tag <tag> <commit> && git push origin refs/tags/<tag>
gh run list -R busFred/mt3 --workflow release.yml --limit 1   # watch this run
```

Use the file names: `gh` cannot find a disabled workflow by its display name.
Watch the run with a background `until` loop on `gh run view <id> --json status,conclusion`
(about 20–25 minutes). Read a failed job with
`gh api repos/busFred/mt3/actions/jobs/<job>/logs`.

**A run that fails before publishing**, in this order:

1. `gh run cancel <id>`, then `gh release view <tag>`. If a release exists, stop: overwriting a
   published release is emergency-only, see `fork-sync-policy`.
2. If only a step at GitHub failed (such as an HTTP 500 while creating the release), keep the tag,
   run `gh run rerun <id> --failed`, and skip step 3.
3. Otherwise fix the cause on `fork-dev`, fast-forward both branches, then move the tag:
   `git push origin :refs/tags/<tag>`, `git tag -f <tag> <fixed>`, push the tag again.

**After it publishes:** `gh workflow disable release.yml` and `release-desktop.yml`,
check `gh release view <tag>` (stable, not draft), and save the commit, contents, review and
anything that went wrong with `own_list.py remember "<text>" --key release-<version>`.

## Extension follow-up (extensions/t3-vscode)

Follow the extension's AGENTS.md and docs/publishing.md; they are binding. In order:

1. `node scripts/sync-vendor.mjs <fork checkout> <tag>` so `vendor/VERSION.json` records the
   released commit. If the tag moved, re-sync; only VERSION.json should change.
2. Raise the patch version in `package.json`. `preview` there decides the Marketplace channel: `true`
   makes packaging pass `--pre-release`, `false` is the release channel. Change it only for the
   channel the owner named. Update the changelog and feature history.
3. A fresh-context regression reviewer signs off on the diff since the last published or
   reviewed commit, and on each later fix.
4. `node scripts/verify-edh.mjs --base-dir <isolated-home> --undo-only` on the final source.
   Any source change, including VERSION.json, needs a new stamp. Never set the waiver.
5. `pnpm package`, then write the `.sha256` beside the VSIX in `target-installer/`.
6. Annotated tag `vX.Y.Z` on the source commit of the VSIX, `gh release create --latest` (never
   `--prerelease`) with the VSIX and checksum, fast-forward `main`, and record the release in
   docs/publishing.md. This needs no yes.
7. Only with the owner's yes to this version and channel:
   `npx vsce publish --packagePath target-installer/<vsix> [--pre-release]`. The Marketplace
   listing can lag; record that rather than claiming it is installable.
8. Commit the new submodule pointer on `fork-dev` only; `build/fork-release` stays on the tag.

Do not roll the release out to the owner's machines unless asked; `fork-sync-policy` has the
fleet recipe.
