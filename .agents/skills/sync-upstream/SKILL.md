---
name: sync-upstream
description: Move the busFred/mt3 fork onto a new upstream T3 Code release, from finding the version to a tested, reviewed branch, then ask the owner whether to publish. Always covers the t3-vscode extension too. Use when the owner says upstream released a version, or asks to sync, migrate, merge or update to upstream. Optional argument is the upstream version (default is the latest stable release).
---

# Sync upstream

Notes stand in the list in `.beads` of the owner's main checkout; run `bd` there, never `bd init`.
First read `bd recall fork-sync-policy`,
`bd recall release-timing` and the note of the newest release, which
`bd memories release-` finds. Where they disagree with this file, the owner's newest decision counts; correct the other place.

Invoking this skill approves the local work only. Pushing, tagging and publishing wait for the
owner's yes in step 8, except the extension's release on GitHub. Write to the owner in short, plain sentences.

## 1. Find the version

1. Target `X`: the argument, else `gh api repos/pingdotgg/t3code/releases/latest -q .tag_name`.
   Never a nightly.
2. Fetch the tag into its own ref, because the fork's tags reuse upstream names:
   `git fetch --no-tags https://github.com/pingdotgg/t3code +refs/tags/vX:refs/tmp/upstream-vX`
3. `git fetch origin`. OLD is `origin/release`, the previous upstream release. NEW is
   `refs/tmp/upstream-vX`. If they are the same commit, say the fork is already on it and stop.
4. FORK is the tip of `fork-dev`. Stop if it has uncommitted or unpushed work. Write down the
   commits of `origin/fork-dev` and `origin/build/fork-release`: step 8 replaces only these.
5. Tell the owner the size: upstream commits, fork commits
   (`git log --oneline --no-merges OLD..FORK`), and how many files both sides changed.

## 2. Ask once

One question round, then work without interrupting:

- Which new upstream features should the VS Code extension get? Show the release's features as a
  table: already there, worth adding, or does not apply. Check the extension's source for each.
- Whether this thread orchestrates the sync, if nobody has said so yet.

Do not ask about publishing here. Later, interrupt only for a visible design change or something
hard to undo.

## 3. Put the fork on top

One agent does this from start to finish in its own worktree:

```bash
git switch -c sync/upstream-X FORK
git rebase --onto refs/tmp/upstream-vX origin/release sync/upstream-X
```

Never rebase from a local `vX` tag. It can be a fork commit, and fork commits then vanish silently.

- Upstream now has the fix or feature: drop the fork's version and use upstream's, UI included.
- Otherwise keep the fork's behaviour inside upstream's new structure.
- Upstream changed a file the fork deleted (a web or desktop translation catalog, or the skills
  `contribution-triage`, `launch-video` and `record-feature-clip`): delete it again.
- `AGENTS.md`: the file of the FORK commit is always the base, so take that one on a conflict
  (`git checkout FORK -- AGENTS.md`; in a rebase `--ours` is upstream's side). Then read
  `git diff OLD NEW -- AGENTS.md` and take over only what affects this fork: changed commands, new
  safety rules, moved or renamed files. Write it in our file's short style. Skip phone apps,
  translations, nightly, pull request rules and upstream's own text. Check that every document our
  file points to still exists. The report lists what was taken and what was skipped.
- Read [references/owner-decisions.md](references/owner-decisions.md) to its last line, in parts
  because one read cuts it off, and run every check in it.
- Report every dropped or merged fork commit with the reason, and every fork test lost because
  upstream deleted its file. Rewrite those tests in upstream's current style.

## 4. Check where syncs break

- **Version order:** `X`, then `X-rev.0`, then `X-rev.1`, then the next upstream version. Update
  code must use `compareT3Versions`; search for `compareSemverVersions`.
- **Links and feeds:** search app code for `pingdotgg/t3code` and `t3.codes/download`. Downloads
  and updates go to the fork; no link reports an issue.
- **Linux:** nothing builds, uploads or recommends a `.deb`. The publish step fails when a listed
  file pattern matches nothing, so change the build and both release workflows together.
- **Database:** migrations work on a fresh database, an old fork database and an upstream one.
- **Permissions:** fork server calls that moved to other files keep their scope checks.
- **Queue:** the fork's message batching still obeys upstream's rules on which message may start.

## 5. Test like the release does

1. `vp run check`, `vp run knip:check`.
2. The test commands in `.github/workflows/release.yml`: every server shard, every web shard, and
   the rest. Spread the shards over machines that are not busy (`fleet` skill).
3. Treat a failure as real until it passes on an idle machine, or fails the same way on plain
   upstream. Never dismiss one as "the machine was busy".

## 6. Look at the real app

Use `test-t3-app` with a copy of the owner's project and session lists, in the VS Code layout. Walk
through the sidebar, a chat, Settings and everything that conflicted. A visible design change needs
a mockup made from the real app and the owner's OK before it is built.

## 7. Extension and review

1. Build the extension features from step 2, with the extension's own checks (its AGENTS.md).
2. One reviewer: the newest Codex Astra at high effort. Give it `git range-diff OLD..FORK NEW..HEAD`, the
   commits that adapt the fork to the new release, the extension's diff and step 4 as a checklist.
3. Fix every confirmed finding, small ones too. Re-check only if there was a blocker.

## 8. Ask before publishing

1. Repair every fault in what is being released and see all checks pass. Older small items stay in
   the list and hold nothing up. Features come out as soon as they are finished, but repairs and
   features never share a version, and each version needs the owner's yes.
2. Ask the owner whether to publish. Name what a yes does: app `X-rev.0` as stable, and replacing
   the history of `fork-dev` and `build/fork-release` on GitHub. The extension goes to GitHub as a
   normal release without asking. For the Marketplace ask separately, with the version and channel.
3. On no, stop here. Leave the reviewed branch in place and say where it is.
4. On yes, keep the old tip with `git update-ref refs/backup/fork-dev-before-X FORK`, then push:
   - `main` and `release`: fast-forward to NEW.
   - `fork-dev` and `build/fork-release`: `--force-with-lease=<branch>:<the commit from step 1>`.
     Refused: somebody pushed since. Bring that work over first, never take the new commit as lease.
5. Follow the `fork-release` skill for the tag, the release and the extension.
6. Move the local `fork-dev` to the new history, run `vp i`, delete the `refs/tmp` entries and
   the worktrees you made, and save what this sync taught with `bd remember "<fact>" --key <name>`.

Install nothing on the owner's machines unless asked.
