#!/usr/bin/env node
/**
 * The one reader of Chromium's network logs of an e2e run (BB_E2E_NET_LOG=1,
 * B30 in docs/reviews/bug-followups.md). For the test server's own address
 * only, it prints each connect attempt that failed: its UTC time, its error
 * codes (Chromium's and the system's) and its local port. Nothing else from
 * the logs is printed: they can hold the machine's proxy and DNS settings,
 * and nobody opens them otherwise.
 *
 * A log is a JSON object, {"constants": {...}, "events": [...]}, written one
 * event to a line; a browser that did not close leaves it unfinished, so the
 * events are read line by line and a line that does not parse is skipped.
 *
 * Usage:  node scripts/e2eNetLog.mjs [--server 127.0.0.1:<port>] [dir]
 *   dir       default test-results/netlog
 *   --server  default: the address in test-results/e2e-server.log's "serving at" line
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The constants and the events of one log's text; unfinished logs give what they hold. */
export function parseNetLog(text) {
  const eventsAt = text.indexOf('"events"');
  if (eventsAt < 0) return { constants: null, events: [] };
  let constants = null;
  try {
    const head = text.slice(0, eventsAt).replace(/^\s*\{\s*"constants"\s*:/, "").replace(/,\s*$/, "");
    constants = JSON.parse(head);
  } catch {
    // No constants: no event can be named, so none is read.
  }
  const events = [];
  const body = text.slice(text.indexOf("[", eventsAt) + 1);
  for (const raw of body.split("\n")) {
    const line = raw.trim().replace(/\]\s*\}?\s*$/, "").replace(/,$/, "");
    if (!line.startsWith("{")) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // The last line of an unfinished log.
    }
  }
  return { constants, events };
}

/**
 * The connect attempts to `server` ("127.0.0.1:<port>") that failed, in time
 * order: { time (ISO), netError (code), name (Chromium's, if the log names it),
 * osError (the system's, if given), localPort (if the log gives it) }.
 */
export function failedConnects({ constants, events }, server) {
  if (!constants) return [];
  const types = constants.logEventTypes ?? {};
  const { PHASE_BEGIN = 1, PHASE_END = 2 } = constants.logEventPhase ?? {};
  const names = new Map(Object.entries(constants.netError ?? {}).map(([name, code]) => [code, name]));
  const offset = Number(constants.timeTickOffset ?? 0);
  const portOf = (address) => (typeof address === "string" ? Number(address.split(":").pop()) || null : null);
  const toServer = new Set();
  const failed = [];
  for (const event of events) {
    const source = event.source?.id;
    const params = event.params ?? {};
    if (event.type === types.TCP_CONNECT_ATTEMPT && event.phase === PHASE_BEGIN) {
      if (params.address === server) toServer.add(source);
      else toServer.delete(source);
    } else if (event.type === types.TCP_CONNECT_ATTEMPT && event.phase === PHASE_END && toServer.has(source)) {
      toServer.delete(source);
      if (params.net_error === undefined || params.net_error === 0) continue;
      failed.push({
        time: new Date(offset + Number(event.time)).toISOString(),
        netError: params.net_error,
        name: names.get(params.net_error) ?? null,
        osError: params.os_error ?? null,
        localPort: portOf(params.source_address ?? params.local_address),
      });
    }
  }
  return failed.sort((a, b) => a.time.localeCompare(b.time));
}

/** One line per failed connect, and nothing else from the log. */
export function describeFailedConnect({ time, netError, name, osError, localPort }) {
  const error = name ? `${name} (${netError})` : `net error ${netError}`;
  const system = osError === null ? "" : `, system error ${osError}`;
  return `${time} ${error}${system}, local port ${localPort ?? "not given"}`;
}

/** The test server's address, from its own log's "serving at" line. */
export function serverAddressFrom(serverLog) {
  return serverLog.match(/serving at http:\/\/([\d.]+:\d+)/)?.[1] ?? null;
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const serverAt = args.indexOf("--server");
  let server = serverAt >= 0 ? args.splice(serverAt, 2)[1] : null;
  server ??= serverAddressFrom(readFileSync(resolve("test-results/e2e-server.log"), "utf8"));
  if (!server) {
    console.error('No server address: give --server, or run e2e first (test-results/e2e-server.log names it).');
    process.exit(2);
  }
  const dir = resolve(args[0] ?? "test-results/netlog");
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  const lines = files.flatMap((name) =>
    failedConnects(parseNetLog(readFileSync(join(dir, name), "utf8")), server).map(
      (connect) => `${describeFailedConnect(connect)}  (${name})`,
    ),
  );
  console.log(lines.length ? lines.sort().join("\n") : `No failed connect to ${server} in ${files.length} logs.`);
}
