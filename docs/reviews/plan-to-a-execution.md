# Plan to A: execution

Written 2026-12-03. Companion to `plan-to-a-2026-12-03.md`, whose numbered steps (0.1, A7, B6 and so on) this document groups into 13 pull requests and says how they are built, tested and landed.

The steps do not change. What changes is that a step is now a commit on a pull request's branch, not a pull request of its own.

## The 13 pull requests

They land strictly in this order, one at a time. The order satisfies every row of the plan's "Fixed orders across steps" table.

| PR | Delivers | Steps | Needs you |
| --- | --- | --- | --- |
| 1 | **Ground.** The e2e queue (below). One line-ending rule. One gate script that CI also runs, with the build. The `preflight` status and the merge lock. Two tsconfigs, `e2e/` type-checked. Lint that guards cycles, layers and file size. Suite timing. Page errors fail tests. Docs truth pass. Hooks that reinstall packages when the lock file changes under a checkout. The four planning documents committed. | Queue, 0.1, 0.3 to 0.10, install hooks | Nothing: I add `preflight` to the ruleset with `gh` |
| 2 | **Proof kit and baselines.** Reference documents, capture and compare commands, the text spike's result, the performance baseline. | 0.2a, 0.2b, 0.11, 0.12 | Decisions 8 to 11, from the spike's numbers |
| 3 | **Safe.** No path deletes data it cannot read; autosave, crash and second-tab handling; the Shape Types, crop and model bugs; export messages; Barlow as default. | 1.1 to 1.12 | A few real project files, if you have them |
| 4 | **Delete and move.** Dead code and a check that keeps it dead; pure colour and geometry modules to their final homes; typed mock paths; shared test helpers, the fake 2D context and the Pixi-stub spike for stage tests. | 2.1 to 2.6, 3.0, F0, F1 | Nothing |
| 5 | **Text layer.** One font registry and outline loader; `src/editor/text/`; frozen line-break corpus; layout as data; the two rule changes; one SVG text serializer. | B2 (fonts half: done in PR 7, `50fae46`), A2 to A5, A9 | Decision 13 |
| 6 | **Text switch.** Our rasteriser; one sprite per text item; Pixi Text deleted. | A6 to A8 | A look at the diff images; decision 14 |
| 7 | **Model and geometry.** Typed document pipeline; item identity; rules out of the store; one geometry and snapping home; golden gesture table; generators as a leaf. | E1 to E5, B1 to B5, F2 | Decision 16 |
| 8 | **UI.** Static inspector tables; one popover; font picker split; keyboard reach; CSS rules. | D8, D1 to D7 | Decision 18 (the popover table) |
| 9 | **App shell.** One honest App-level test suite; components read stores; `useEditorController` deleted. | F3, B6, F4 | Nothing |
| 10 | **Harness and e2e.** Read-only harness; hook divs deleted; the real-mouse pilot and what follows; matrix checked by script. | C1 to C7 | The pilot's go or stop, if it is close |
| 11 | **Stage.** `rendering/` regrouped; `PixiItemLayer.tsx` split into tested builders; one texture owner; image store. | 4.1 to 4.4 | Nothing |
| 12 | **HarfBuzz for export.** The GSUB port deleted. Skipped if decision 12 is no. | A10, A11 | Decision 12 |
| 13 | **Machine and close.** The gesture machine finished; `ARCHITECTURE.md` as a map; every ratchet at zero. | E6 to E9, 4.5, 5.1 to 5.3 | Nothing |

Two places can stop early, as the plan says: PR 6 does not start if the spike in PR 2 fails its pass condition, and PR 10's real-mouse work stops at the pilot if the pilot fails.

## Keeping the machine usable: one e2e run at a time

Three things caused the pile-up in November: several gates ran at once, sessions re-ran whole gates blindly after a failure, and every merge made every other open pull request stale. This plan removes each cause.

### The e2e queue (first commit of PR 1)

- **One browser run at a time on this machine, whatever started it.** `scripts/run-e2e.mjs` takes a turn before it starts Playwright. `npm run e2e`, the gate and the proof kit all go through it, so they all queue.
- **How.** A folder inside the shared `.git` directory, which every worktree of this clone sees and which is never committed. Each waiting run writes a ticket. The oldest ticket whose process is alive holds the turn; the others wait and print their position and who holds it. No daemon.
- **No orphans.** A ticket whose process has died is removed by the next run that looks. A waiting run exits if its parent process has gone, so a stopped task cannot wake up later and test a tree that has moved on.
- **No way round it by accident.** `playwright.config.ts` refuses to start unless the queue started it, so a bare `npx playwright test` fails with a message that names the right command.
- **A pause switch for you.** `npm run e2e:pause` stops any new run from starting (the one in progress finishes); `npm run e2e:resume` lets the queue move again; `npm run e2e:status` shows the holder and the queue.
- **Lighter runs.** Runs are already below normal priority. The worker count (8 today, on 24 cores) becomes a setting, `BB_E2E_WORKERS`, so you can turn it down without a code change.

### Rules that keep the number of runs small

- **One pull request is in its landing cycle at a time**: fresh main merged in, one gate, review, fixes, merge. Nothing else is gated meanwhile, so no gate is made stale by another merge.
- **The full suite runs once per pull request, at the end, through `npm run preflight`**, and once more only if review fixes or a merge of main changed the branch.
- **While building, only named spec files run**, and only for steps that touch rendering, interaction or the specs themselves. Lint, type-check and unit tests need no GPU and are the check for every other step.
- **After a failure, only the failed specs are re-run.** Never the whole gate blindly.
- **Expected load:** about 2 to 3 full runs per pull request, so 30 to 40 over the whole programme, each alone on the machine.

## Who does what

| Role | Model | Does |
| --- | --- | --- |
| Me, in this session | Fable | Starts the coordinator. Checks each pull request's result against its diff before telling you anything. Brings you decisions and anything that needs you. Reviews two designs before they are built: the rasteriser's layout and paint data (PR 6) and the gesture machine's state, event and effect types (PR 13). Replaces the coordinator if it degrades. |
| Coordinator, one long-running session | Opus | Owns the sequence. For each pull request: cuts the branch, hands each step to an author with a brief, checks the step, runs the gate, drives review and fixes, merges when allowed. Keeps a ledger. Never runs two landing cycles at once. |
| Authors, subagents of the coordinator | Opus | One step each: read the cited moves in the designs file (corrections first), make the change, run the fast checks, commit. |
| Reviewer, one session per pull request | Opus | Started by the coordinator through `/start-review`, exactly as `author-protocol.md` on main says: it comes to the pull request cold, posts its findings and verdict as comments, and stays open for you to question. |

- **The ledger** is `docs/reviews/plan-to-a-progress.md`: one line per step with its commit, its checks and anything left open. The coordinator updates it after every step, so a compacted or restarted session loses nothing and you can see where things stand at any time.
- **Nothing waits on a session being started.** Authors are subagents, which the coordinator can start by itself. If the app refuses the coordinator a reviewer session (it has refused relayed starts before), the coordinator does not wait: it runs the same reviewer brief as a fresh Opus subagent, which posts the same comments, and says so in the ledger and to you.
- **Review through `/start-review`, started by the coordinator.** You gave that permission on 2026-12-03 for this programme. Nearly every one of these pull requests touches a path on the always-escalate list (`package.json`, `CLAUDE.md`, the gate), so most will end at NEEDS MIKE, which you handle directly in the coordinator's session.
- **Working ahead without a second gate.** While a pull request waits for review or for you, the coordinator may start building the next one on top of it. That branch opens no pull request and runs no full gate until the one beneath it has merged and main is merged in.

## One pull request, start to finish

1. Branch from fresh main in its own worktree; install; check the bundled fonts are real files, not LFS stubs.
2. For each step in order: an author makes the change and commits; lint, type-check and unit tests pass; named specs run through the queue if the step needs them; a rendering step attaches its proof-kit table.
3. The ledger line for the step is written.
4. When all steps are in: push. The pre-push hook is the gate: it queues, runs everything and, from PR 1 on, posts the `preflight` status. No second gate is run by hand. Then the pull request is opened (its description opens with `## Problem`), with the main checkout's install checked first.
5. `/start-review`: one review, one fix round, a verdict. If the head moved after the verdict, a new verdict at the new head.
6. On NEEDS MIKE you decide in the coordinator's session; on a clean APPROVE it merges by the protocol. Squash-merge; the next pull request starts from the new main.

## Answered by the owner on 2026-12-03

1. **Go.** Work starts with PR 1.
2. **The ruleset.** I add `preflight` to the "Protect main" ruleset with `gh`, once PR 1's head carries that status and before PR 1 merges. The coordinator does not change repository settings.
3. **Reviews** are started by the coordinator through `/start-review`; NEEDS MIKE verdicts go to you directly.
4. **The main checkout's install is kept fresh.** Before a pull request is opened, the coordinator compares the main checkout's installed packages with its lock file and, only if they differ, runs `npm install --ignore-scripts` there. It touches nothing else in the main checkout. PR 1 also adds hooks that do the same whenever a merge or checkout changes the lock file, so a pull of main keeps itself fresh.
