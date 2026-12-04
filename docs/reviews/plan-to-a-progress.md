# Plan to A: progress ledger

One line per step: its commit, the checks it passed, and anything left open.
Kept by the coordinator session after every step, so a restarted or
compacted session can carry on from here. The plan is
`plan-to-a-2026-12-03.md`; the grouping into pull requests and the rules
for running it are in `plan-to-a-execution.md`.

## Notes that apply to the whole programme

- Decision 1 moves the gate from the pre-push hook to a run after the push
  that posts the `preflight` status (`GATE/G1` and its correction). Where
  `plan-to-a-execution.md` says "the pre-push hook is the gate", read: from
  step 0.4 on, push first, then `npm run preflight` runs the full suite
  through the e2e queue and posts the status.
- Decision 1 keeps `--skip-clean-check` (a dirty-tree run posts no status),
  and decision 4 keeps coverage in `npm test`. Both override `GATE/G1`'s
  text where they differ.

## PR 1: Ground

Branch `claude/plan-a-01-ground-acd048`, cut from `e88636d`.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Queue | `60ae283`, `f475aa0` | lint, typecheck, `vitest run scripts` (6 tests); real runs: two `npm run e2e` on the smoke spec started together ran one after the other (B waited 23 s); a planted dead holder ticket removed by status; pause held a run, resume released it; a waiting run whose background task was stopped (TaskStop) exited with "parent process gone" and left no process (needed `f475aa0`: Git Bash's forked shells break Windows parent ids, so the walk follows MSYS `ps`); bare `npx playwright test` refuses naming `npm run e2e`. | None. |
| 0.1 | `29010f5` | `git ls-files --eol`: no `i/crlf` or `i/mixed`; `git diff --ignore-cr-at-eol` against the parent changes only `.gitattributes`. Proven in an LF checkout (a clone with `core.autocrlf=false`, `core.eol=lf`: 742 files `w/lf`): `vite build` asset names identical to the same clone at `e88636d`, where the 26 files were CRLF. Done myself (git commands only), with no other PR open. | Branches cut before this merge main with `-X renormalize`. |
| Install hooks | `7876140` | In a scratch repo with a fake `npm` on the path: a branch checkout or merge that changes `package-lock.json` prints one line and runs `npm install` once; a checkout or merge that leaves it alone, and file checkouts, run nothing (4 calls for 4 changing operations). `.githooks/*` pinned to `eol=lf` so a sourced script never reads a carriage return. Done myself (three short shell files). | None. |
| 0.3 | `3236d1b` | `node scripts/preflight.mjs --skip-e2e` on a clean tree: clean, lint, typecheck, 2622 unit tests, build, all passed (55 s). Prettier removed (decision 4); coverage kept in `npm test` and `--skip-clean-check` kept (decisions 4 and 1); pointers from `ci.yml`, `playwright.config.ts`, `reviewer-prompt.md` only (GATE simpler route); Node `24.x` in `engines` read by both workflows. | `reviewer-prompt.md:74` ("CI already has") and the "Preflight Gate" claim that gates in several checkouts run without waiting are false; both are 0.4's rewrite. The Pages workflow no longer type-checks (build is `vite build`), as G1 intends: main only takes pull requests whose required `quality` check type-checked. |
| 0.4 | `abd1f51`, `6a278b7` | `npx vitest run scripts` (18 tests: status posted only on a full run, failure names the step, tree-changed check, a failed post fails the run, exact `gh api` arguments); "push first" on an unpushed scratch commit in 0.5 s with nothing posted; `commitOnGitHub` true for `6c1d49c`, false for the scratch commit (read-only); `npm run preflight -- --skip-e2e --skip-clean-check` passes and posts nothing. My follow-up commit replaces `import.meta.main` (absent before Node 24.2) with an argv check, so the gate cannot silently run nothing. | The real pending-then-success on a pushed head is proven when PR 1 is pushed. The ruleset needs `preflight` (no `integration_id`) and strict on before PR 1 merges: the planning session's job. Mike to be told his `settings.local.json` PR-creation hook is now redundant. `plan-to-a-execution.md:69` ("the pre-push hook is the gate") is superseded; see the note at the top. |
| 0.5 | `2c47418`, `ec33d26`, `46db12a` | Lint, typecheck (`tsc -p e2e`: 75 errors before, 0 after; a removed import in a spec is caught), `npm test` with the floors, `preflight --skip-e2e --skip-clean-check`; `dist/assets` names identical before and after; `tsc -b` emits nothing (`tsBuildInfoFile` under `node_modules/.tmp`); the six specs whose runtime code changed (groups, transforms, export-svg, library, selection-gestures, groups.layers) 83 passed through the queue. Floors: document 98/92/99/98, core 96/95/96/96, state 95/96/93/95, persistence 84/89/69/84 (statements/branches/functions/lines). | Every other checkout (the main one included) shows its stray emitted root files (`vite.config.js`, `*.d.ts`, `*.tsbuildinfo`) as untracked once this merges, and must delete them once; this one had only `tsconfig.node.tsbuildinfo`. `StageDebugInfo` is a src export used only by e2e (for knip in 2.5). |
| 0.6 | `1850ab5`, `4974d7e` | First live no-cycle run: 8 lines, all in the three known cycles. After the breaks lint is clean; `lintGuards.test.ts` (no-cycle, Vitest and Playwright `.only`) fails when the TypeScript settings line is removed and passes with it. Tests 2634 before, 2634 after the moves, 2637 with the guards; `preflight --skip-e2e --skip-clean-check` passes. Lint 15.5 s to 19.3 s. Every JS chunk hash changes (import order), as expected; no e2e run needed until the gate. `scripts/*.mjs` now linted. | Leftover non-cycle re-exports (`documentDefaults.ts` `createGroupNode`, `selectionInspectorModel.ts` `DimensionAction`) left for 2.1/2.2. knip (2.5) needs an ignore for `src/test/lintGuardFixtures/`. |
