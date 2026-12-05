#!/usr/bin/env node
/**
 * The one reader of Chromium's network logs of an e2e run (BB_E2E_NET_LOG=1,
 * B30 in docs/reviews/bug-followups.md). For the test server's own address
 * only, it prints each connect attempt that failed: its UTC time, its error
 * code and its local port when the log gives one. Nothing else from the logs
 * is printed: they can hold the machine's proxy and DNS settings, and nobody
 * opens them otherwise.
 *
 * The format, from Chromium's own source (net/log/file_net_log_observer.cc,
 * net/log/net_log_event_type_list.h) and its viewer (catapult's
 * netlog_viewer): the file starts `{"constants":` with the constants, then
 * `,\n"events": [\n`, then one event a line, each followed by `,\n`; a
 * finished log ends `]}` (after `polledData`, if any). A browser that stops
 * without finishing leaves it unclosed, which the viewer mends by cutting at
 * the last `,\n` and adding `]}`; so does this reader. An event's `type` and
 * `phase` are numbers named in `constants.logEventTypes` and
 * `constants.logEventPhase`; `time` is a string of milliseconds after
 * `constants.timeTickOffset`. A connect attempt is a TCP_CONNECT_ATTEMPT on
 * a socket's source: its BEGIN has `address`, its END `net_error` when it
 * failed (and `local_address` when it succeeded), linked by `source.id`.
 *
 * Every outcome has its own message and exit code (OUTCOMES), so that
 * "nothing found" is never mistaken for a log the reader could not read.
 *
 * Usage:  node scripts/e2eNetLog.mjs [--server 127.0.0.1:<port>] [dir]
 *   dir       default test-results/netlog
 *   --server  default: the address in test-results/e2e-server.log's "serving at" line
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The outcomes, from least to most read, each with its exit code and message. */
export const OUTCOMES = {
  missing: { code: 3, message: "no log file" },
  unparseable: { code: 4, message: "not readable as a network log" },
  noEvents: { code: 5, message: "read, with no events" },
  noConnectAttempts: { code: 6, message: "events, but no connect attempt" },
  noneToAddress: { code: 7, message: "connect attempts, but no failed one to the address" },
  found: { code: 0, message: "failed connects to the address" },
};
const ORDER = ["missing", "unparseable", "noEvents", "noConnectAttempts", "noneToAddress", "found"];

/** The log's object, mending an unfinished one as Chromium's viewer does; null when it cannot be read. */
export function parseNetLog(text) {
  try {
    return JSON.parse(text);
  } catch {
    const end = Math.max(text.lastIndexOf(",\n"), text.lastIndexOf(",\r"));
    if (end < 0) return null;
    try {
      return JSON.parse(`${text.slice(0, end)}]}`);
    } catch {
      return null;
    }
  }
}

/**
 * What one log says of `server` ("127.0.0.1:<port>"): its outcome and the
 * failed connects to it, in time order: { time (ISO), netError (code), name
 * (Chromium's, if the log names it), localPort (when given) }.
 */
export function failedConnects(log, server) {
  const constants = log?.constants;
  if (!constants || typeof constants !== "object" || !Array.isArray(log.events)) return { outcome: "unparseable", connects: [] };
  if (log.events.length === 0) return { outcome: "noEvents", connects: [] };
  const attempt = constants.logEventTypes?.TCP_CONNECT_ATTEMPT;
  const { PHASE_BEGIN = 1, PHASE_END = 2 } = constants.logEventPhase ?? {};
  const names = new Map(Object.entries(constants.netError ?? {}).map(([name, code]) => [code, name]));
  const offset = Number(constants.timeTickOffset ?? 0);
  const portOf = (address) => (typeof address === "string" ? Number(address.split(":").pop()) || null : null);
  const toServer = new Set();
  const connects = [];
  let attempts = 0;
  for (const event of log.events) {
    if (attempt === undefined || event?.type !== attempt) continue;
    const source = event.source?.id;
    const params = event.params ?? {};
    if (event.phase === PHASE_BEGIN) {
      attempts += 1;
      if (params.address === server) toServer.add(source);
      else toServer.delete(source);
    } else if (event.phase === PHASE_END && toServer.has(source)) {
      toServer.delete(source);
      if (typeof params.net_error !== "number" || params.net_error === 0) continue;
      connects.push({
        time: new Date(offset + Number(event.time)).toISOString(),
        netError: params.net_error,
        name: names.get(params.net_error) ?? null,
        localPort: portOf(params.local_address ?? params.source_address),
      });
    }
  }
  connects.sort((a, b) => a.time.localeCompare(b.time));
  const outcome = attempts === 0 ? "noConnectAttempts" : connects.length === 0 ? "noneToAddress" : "found";
  return { outcome, connects };
}

/** One line per failed connect, and nothing else from the log. */
export function describeFailedConnect({ time, netError, name, localPort }) {
  return `${time} ${name ? `${name} (${netError})` : `net error ${netError}`}, local port ${localPort ?? "not given"}`;
}

/** The test server's address, from its own log's "serving at" line. */
export function serverAddressFrom(serverLog) {
  return serverLog.match(/serving at http:\/\/([\d.]+:\d+)/)?.[1] ?? null;
}

/**
 * Reads every log in `dir` for `server`: the lines to print and the exit
 * code, that of the most-read outcome of any log.
 */
export function readNetLogs(dir, server) {
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).sort() : [];
  if (files.length === 0) return { code: OUTCOMES.missing.code, lines: [`${dir}: ${OUTCOMES.missing.message}.`] };
  const lines = [];
  let best = 0;
  for (const name of files) {
    const log = parseNetLog(readFileSync(join(dir, name), "utf8"));
    const { outcome, connects } = log === null ? { outcome: "unparseable", connects: [] } : failedConnects(log, server);
    best = Math.max(best, ORDER.indexOf(outcome));
    lines.push(`${name}: ${OUTCOMES[outcome].message}.`);
    lines.push(...connects.map((connect) => `  ${describeFailedConnect(connect)}`));
  }
  return { code: OUTCOMES[ORDER[best]].code, lines };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const serverAt = args.indexOf("--server");
  let server = serverAt >= 0 ? args.splice(serverAt, 2)[1] : null;
  const serverLog = resolve("test-results/e2e-server.log");
  server ??= existsSync(serverLog) ? serverAddressFrom(readFileSync(serverLog, "utf8")) : null;
  if (!server) {
    console.error("No server address: give --server, or run e2e first (test-results/e2e-server.log names it).");
    process.exit(2);
  }
  const { code, lines } = readNetLogs(resolve(args[0] ?? "test-results/netlog"), server);
  console.log([`Failed connects to ${server}:`, ...lines].join("\n"));
  process.exit(code);
}
