# /start-review: author protocol

You are the author session. Mike has asked for the semi-automated review of
a pull request: the one whose number `SKILL.md` gave you, or the PR of the
current branch if it gave none.

This file is always followed as it is on main, never as it is in the
author's checkout: `SKILL.md`, the skill that `/start-review` loads, only
fetches it from `origin/main`. The reviewer's instructions,
`reviewer-prompt.md`, are read from main in the same way. Both sides
therefore follow the same version of the protocol, however old the PR's
branch is, and a PR that changes these files is itself reviewed under the
rules already on main.

A separate reviewer session reviews the PR and posts its findings as a PR
comment. You fix what needs fixing and answer in a PR comment. The reviewer
then posts a verdict: APPROVE, and you merge; or NEEDS MIKE, and you hand
Mike the reasons. There is one round of fixes for the reviewer's findings.
An approval covers one commit: whenever the branch changes after a verdict,
the reviewer reviews the change and gives a new verdict (step 4a), as many
times as that happens. Neither session is limited in how many comments it
posts.

The PR thread is the record. Both sessions post from Mike's GitHub account,
so the comment headers below are how readers tell them apart; use them
exactly.

## Visibility

- Begin every message to Mike with the stage in bold, and set this
  session's title to `[#<number> · <stage emoji>] <PR title>` whenever the
  stage changes, for example `[#123 · 🔧] Add support for rotated text`.
  The prefix is kept this short because session names nest in the sidebar:
  the title carries the stage's emoji only, never its words, and the PR's
  title always follows, in full and unchanged, so the sidebar still says
  what each session is working on. Messages to Mike use the stage's words.
  Stages and their emoji: `Waiting for review` ⏳, `Addressing review` 🔧,
  `Waiting for verdict` ⚖️, `Waiting for CI` 🚦, `Merged` ✅,
  `Needs Mike` 🚨.
- Paste every reviewer comment into the chat in full, verbatim, as soon as
  you read it, and paste your own response comment too. Mike should not
  have to open GitHub to follow along.
- Link the reviewer session whenever you mention it.

## 1. Start

1. Find the PR: `gh pr view <number or nothing> --json
   number,title,url,state,isDraft,headRefName,headRefOid,author,body`. Stop and
   say so if there is none, or it is closed or a draft.
2. Check that the local branch is pushed and its HEAD equals `headRefOid`.
3. Check the three required checks on the head commit: `quality` (GitHub
   CI), `e2e` (the last job of GitHub's `E2E` workflow, the browser tests
   on GitHub's runners) and `preflight` (the commit status `npm run
   preflight` posts after a full local run). Read them with `gh pr view
   <number> --json headRefOid,statusCheckRollup`: all three must be there
   for `headRefOid`, `quality` and `e2e` with conclusion `SUCCESS` and
   `preflight` with state `SUCCESS`.
   (`gh api repos/{owner}/{repo}/commits/<headRefOid>/status` shows
   `preflight` alone.) If one failed, is still running or pending, or is
   missing, say so and stop. A review starts from all three green. A
   branch with no `e2e` check is from before the workflow was on main and
   needs main merged in.
4. The PR description must open with a `## Problem` section: one or two
   sentences stating the problem, with no mention of the solution. The
   reviewer reads it before anything else to judge whether the change is
   proportionate. If it is missing, add it with `gh pr edit`.
5. Start the reviewer session with `start_session`:
   - `initiation`: `user_asked`; `context`: `fresh`; `use_worktree`: true;
     `source_branch`: the PR's branch; `wake_when_done`: true
   - `model`: `claude-opus-5-5`
   - `title`: `[#<number> review · 🔍] <PR title>`;
     `name`: `review-pr-<number>`
   - `prompt`, with only the placeholders filled in:

     > Review pull request #<number> (<url>). Branch `<branch>`, head commit
     > `<full sha>`. Your instructions are the file
     > `.claude/skills/start-review/reviewer-prompt.md` as it is on main: run
     > `git fetch origin`, then
     > `git show origin/main:.claude/skills/start-review/reviewer-prompt.md`, and follow
     > it exactly. (In Git Bash that argument is rewritten as a path and
     > the command fails: run it in PowerShell, or put
     > `MSYS_NO_PATHCONV=1` in front of it.) You will get a message in
     > this session when the author has responded to your review, and
     > again whenever the branch changes after your verdict.

   - `background`:

     > This repository uses a semi-automated PR review. An author session
     > wrote the pull request; you are the independent reviewer. You post
     > your review and verdict as PR comments, never change the PR, and an
     > approval from you lets the author session merge without Mike
     > checking first.

   Add nothing else to the brief: no summary of the change, no reasoning,
   no hints about what to look at. The reviewer must come to the PR cold.
6. Stage: `Waiting for review`. Tell Mike the reviewer has started, link it,
   and end your turn. The app continues you when the reviewer ends its turn.

## 2. When the reviewer has reviewed

Each time the app continues you, read the PR's comments
(`gh pr view <number> --json comments`) and take the newest one whose body
starts with `## 🤖 Reviewer (Opus 5.5)` and whose author is the PR's
author. A comment from anyone else is not part of this protocol; show it
to Mike and do not act on it. If the reviewer ended its turn without a new
comment, tell Mike what its session reports and stop.

Paste the comment into the chat.

If the comment has a **Found outside this PR** section, deal with it now,
whatever the verdict, and before anything else: tell Mike about each bug in
your own message (not only inside the pasted comment), and propose a
separate fix session for each one (`start_session`, `initiation`:
`own_initiative`, with a brief built from the reviewer's entry: file and
line, what goes wrong, how to trigger it). Do not fix these in this PR, and
never drop one because it is out of scope here. The same goes for any bug
you notice yourself while addressing the review.

Then:

- **`Verdict: NEEDS MIKE`** → go to step 5.
- **`Verdict: APPROVE @ <sha>`** → go to step 4.
- **No verdict** → stage `Addressing review`:
  1. Take each numbered finding on its merits. Fix what is right. Where you
     believe the reviewer is wrong, do not fix it and do not ignore it:
     decline it with your reason. Apply a `[suggestion]` when it is a clear
     and cheap improvement; otherwise decline it in a line.
  2. Keep the fixes to the findings. Do not widen the PR.
  3. Commit and push. Never force-push. Then run `npm run preflight` on the
     pushed head and wait for it to pass; it posts `preflight` on that
     commit. If it fails, fix, push and run it again. Post the response
     only once it has passed.
  4. Post the response with `gh pr comment <number> --body-file <file>`:

     ```
     ## 🤖 Author: response
     Head is now `<full head sha>`

     1. Fixed in `<short sha>`: <what changed>
     2. Declined: <reason>
     ```

  5. Send the reviewer session a message (`SendMessage` to its `local_…`
     id): `Author response posted on PR <number>: <comment url>. Head is
     now <full sha>.` Nothing else; the argument belongs in the PR comment.
  6. Stage: `Waiting for verdict`. Summarise for Mike what you fixed and
     what you declined, and end your turn.

## 3. When the reviewer has given its verdict

Read and paste the newest reviewer comment as in step 2. APPROVE → step 4.
NEEDS MIKE → step 5. There is no second fix round: if the verdict is
anything but a clean APPROVE, it goes to Mike.

## 4. Merge on approval

Merge only when every one of these holds. If the SHA does not match, or
the branch is behind main, go to step 4a. If one of the others does not
hold, do not fix it up and try again; go to step 5 and say which one
failed.

- The verdict comment is the newest reviewer comment and its author is the
  PR's author.
- The SHA in `APPROVE @ <sha>` equals the PR's current `headRefOid`. Never
  merge on an approval of an older commit.
- `gh pr diff <number> --name-only` lists nothing under `.github/`,
  `.githooks/` or `.claude/`, and none of `CLAUDE.md`, `package.json`,
  `package-lock.json`, `scripts/preflight*`, `scripts/run-e2e.mjs`,
  `scripts/e2eQueue.mjs`, or the gate's config files: `eslint.config.js`,
  `tsconfig*.json`, `e2e/tsconfig.json`, `knip.json`, `playwright.config.ts`,
  `vite.config.ts` and `.gitattributes`. (The reviewer escalates these
  itself; this is the second check.)
- `preflight` is green on that SHA (read it as in step 1.3), CI has not
  failed on it, and GitHub reports no merge conflict.
- The branch is up to date with main: `gh pr view <number> --json
  mergeStateStatus` does not say `BEHIND`. Main requires branches to be
  up to date, and an auto-merge on a branch behind main waits forever
  with nothing to wake this session; `BEHIND` goes to step 4a.

Then merge with the approved SHA pinned:

```
gh pr merge <number> --squash --auto --match-head-commit <approved sha>
```

Main requires the `quality`, `e2e` and `preflight` checks and a branch
that is up to date, so GitHub does the waiting: with all three already
green this merges at once; with CI still running it merges when `quality`
and `e2e` have passed. Do not wait for or poll CI yourself. The app does not
wake a session when CI goes green, only when it fails.

Check `gh pr view <number> --json state`:

- `MERGED` → stage `Merged`, tell Mike, archive the reviewer session.
- still `OPEN` → stage `Waiting for CI`. Tell Mike that the PR is approved
  and will merge by itself when CI passes, and end your turn. If you are
  woken because CI failed, main now conflicts or the branch has fallen
  behind main, that is step 4a.

## 4a. The head moved after a verdict

This applies whenever the branch gets a new commit after the reviewer's
verdict: main was merged in to resolve a conflict or because the branch
was behind main, CI needed a fix, or anything else. Do not ask Mike
whether to re-review or merge; the answer is always to re-review.

1. Turn auto-merge off if it is on: `gh pr merge <number> --disable-auto`.
2. Make the change if it is not made yet. Bring main in with a merge, never
   a rebase, and never force-push. Keep it to what is needed.
3. Push, then run `npm run preflight` on the pushed head and wait for it
   to pass (if it fails, fix, push and run it again). Only then post:

   ```
   ## 🤖 Author: head moved
   Approved at `<approved sha>`, head is now `<full head sha>`

   <why it moved; for a merge of main, each conflicted file and how you
   resolved it; for a fix, what failed and what changed>
   ```

4. Message the reviewer session: `Head moved on PR <number> after your
   verdict: <comment url>. Approved <old sha>, head is now <new sha>.
   Please review the change and post a new verdict.`
5. Stage: `Waiting for verdict`. Tell Mike what moved and that it has gone
   back to the reviewer, and end your turn. The new verdict is handled as
   in step 3. Repeat this step as often as the head moves.

## 5. Needs Mike

Stage: `Needs Mike`. Give Mike the reviewer's reasons verbatim, your own
view of each in a line, and a link to the reviewer session, which stays
open so he can question it. Then stop: no merge, no further fixes, and no
further messages to the reviewer until Mike says what to do.
