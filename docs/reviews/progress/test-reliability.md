# Test reliability: housekeeping, B39, B34, B38, then B30 and B35

Branch `claude/test-reliability`, cut from `origin/main` at `e578bcca` (the brief named `64b4d5cc`, PR 279; main had moved on by four feature PRs, #274, #276, #280 and #281, none of which touch `scripts/`, `e2e/support/` or `playwright.config.ts`). One commit per item, each with the test that failed first. Browser runs headless, one at a time through the queue; `npm run e2e:status` in its own command before every vitest, tsc, eslint, knip, build or browser run. Nothing pushed: the coordinator gates, opens the pull request and runs the review.

## Protected paths

None changed so far. Any change to `playwright.config.ts`, `scripts/preflight.mjs`, `.githooks`, `CLAUDE.md`, `eslint.config.js`, `vite.config.ts`, `.gitattributes` or `.claude/` is named here before it is built, and goes to Mike with the verdict.

## Commits

| Item | Commit | What it proved | Test that failed first | Open |
| --- | --- | --- | --- | --- |
| A: housekeeping (docs only) | this commit | B1, B2, B9 fixed (PR 279), B32 not a bug and pinned (PR 279), B27 fixed (PR 275); B40 added as worded in the brief; closing lines for the C5 pilot's Escape failure (believed gone: PR 279's always-attached keydown listener removes race (iii)'s window) and CT-11's one flaky attempt (still watched through the gate's retry list). The E1 spike report moved from `claude/plan-a-step-e1` (`b118de4`) to `docs/spikes/e1-pointer-source.md`, byte for byte (same blob, `ff86b7c5`); `pr-07.md` row E1 points at it. | `src/test/docs.test.ts` failed on the moved report: 5 paths and 10 handler names of its day (2026-12-03) are gone from the code. Passed after the 15 names went into `NOT_PATHS` and `EXTERNAL_NAMES` with one reason, as the F1 spike record's names already are (11 of 11). | |
| B39: the socket-error line names the client port | this commit | Cause, shown with a scratch probe on a plain Node server and then by the test: when a client resets a connection mid-request, Node reports `clientError` ECONNRESET after the socket is destroyed, and `socket.remotePort` reads the handle, which is gone; a malformed request (socket still open) did name its port. Fix: the connection log moves out of `scripts/e2e-server.mjs` into `scripts/e2eServerConnections.mjs` (`watchConnections`, same lines and counts), which keeps each socket's port from its `connection` event. The server still starts and serves: `e2e/editor.smoke.spec.ts`, 6 passed. Both knip runs clean; lint of the three files. | `scripts/e2eServerConnections.test.mjs`, "names the client port of a connection reset in the middle of a request": got `client port undefined` (the log's text) for the client's port before the fix; 3 of 3 pass after, five runs. | |
