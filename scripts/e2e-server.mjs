#!/usr/bin/env node
/**
 * E2E preview server — serves this checkout's production build (dist/) on a
 * free port and announces the address on stderr.
 *
 * Started by playwright.config.ts as its webServer, right after
 * `npm run build`. The port is 0, so the operating system assigns a free one
 * at the moment the server binds: two checkouts running e2e at the same time
 * can never end up on the same port, and there is no fixed port for a stale
 * or foreign server to sit on.
 *
 * Playwright reads the address from the line printed below (webServer.wait
 * in playwright.config.ts) and uses it as the tests' baseURL. Keep the line
 * and that regular expression in sync.
 *
 * Usage:  node scripts/e2e-server.mjs
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { preview } from "vite";
import { watchConnections, watchSlowRequests } from "./e2eServerConnections.mjs";

const root = resolve(import.meta.dirname, "..");
const host = "127.0.0.1";

const server = await preview({
  root,
  preview: { host, port: 0, strictPort: true },
});

const { port } = server.httpServer.address();
const distDir = resolve(root, server.config.build.outDir);

// stderr, because Playwright shows a webServer's stderr by default: every
// run then says which checkout's build it is testing.
console.error(`E2E preview server: serving ${distDir} at http://${host}:${port}`);

// Diagnostics for B30 (docs/reviews/bug-followups.md): a page sometimes cannot
// reach this server. test-results/e2e-server.log gets, with UTC times to set
// beside the failed requests in the gate's e2e summary: the address it serves
// at (a "serving at" line, first), socket errors with the client's port, the
// connection counts every 10 s while they change, each request slower than 1 s
// to answer or closed unanswered, with its path, status and client port (B35),
// and changes in the machine's network addresses, which make Chromium fail
// every request in flight with ERR_NETWORK_CHANGED. Address changes also go to stderr, by interface name
// only (no addresses); a quiet run prints nothing more.
const log = resolve(root, "test-results/e2e-server.log");
mkdirSync(dirname(log), { recursive: true });
function note(line, loud = false) {
  const text = `${new Date().toISOString()} ${line}`;
  if (loud) console.error(`E2E preview server: ${text}`);
  try {
    appendFileSync(log, `${text}\n`);
  } catch {
    // A diagnostic: a file that cannot be written must not stop the server.
  }
}
// The address, to match a failed request or a network log's connects to this server.
note(`serving at http://${host}:${port}`);
const connections = watchConnections(server.httpServer, note);
// B35: a request slower than a second to answer, set beside slow start-ups.
watchSlowRequests(server.httpServer, note);
const addresses = () =>
  Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? []).map((a) => `${name}\t${a.address}`));
let known = addresses();
let tick = 0;
let counted = "";
setInterval(() => {
  const now = addresses();
  const changes = {};
  for (const entry of known) if (!now.includes(entry)) (changes[entry.split("\t")[0]] ??= [0, 0])[0]++;
  for (const entry of now) if (!known.includes(entry)) (changes[entry.split("\t")[0]] ??= [0, 0])[1]++;
  const text = Object.entries(changes).map(([name, [gone, added]]) => `${name}${gone ? ` -${gone}` : ""}${added ? ` +${added}` : ""}`);
  if (text.length > 0) note(`network addresses changed (addresses per interface): ${text.join(", ")}`, true);
  known = now;
  const { open, peak, total } = connections;
  const counts = `connections: ${open} open, peak ${peak}, ${total} so far`;
  if (++tick % 10 === 0 && counts !== counted) note((counted = counts));
}, 1000).unref();
