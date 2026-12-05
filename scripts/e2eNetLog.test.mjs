// @vitest-environment node
/**
 * The network-log reader (scripts/e2eNetLog.mjs), on small hand-made logs
 * written the way Chromium's net/log/file_net_log_observer.cc writes them:
 * never on a real one.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeFailedConnect, failedConnects, OUTCOMES, parseNetLog, readNetLogs, serverAddressFrom } from "./e2eNetLog.mjs";

const SERVER = "127.0.0.1:51290";
const OTHER = "10.9.8.7:3128";
const OFFSET = 1796400000000;

// Names map to numbers, as in a real log; the events carry the numbers only.
const constants = {
  logFormatVersion: 1,
  logEventTypes: { REQUEST_ALIVE: 2, TCP_CONNECT: 30, TCP_CONNECT_ATTEMPT: 31 },
  logEventPhase: { PHASE_BEGIN: 1, PHASE_END: 2, PHASE_NONE: 0 },
  logSourceType: { URL_REQUEST: 1, SOCKET: 8 },
  netError: { ERR_CONNECTION_REFUSED: -102, ERR_CONNECTION_FAILED: -104 },
  timeTickOffset: String(OFFSET),
};
const event = (time, type, phase, source, params) => ({
  params,
  phase,
  source: { id: source, start_time: String(time), type: 8 },
  time: String(time),
  type,
});

const SUCCEEDED = [
  event(1000, 30, 1, 7, { address_list: [SERVER] }),
  event(1000, 31, 1, 7, { address: SERVER }),
  event(1001, 31, 2, 7, { local_address: "127.0.0.1:60001", remote_address: SERVER }),
  event(1001, 30, 2, 7, { source_address: "127.0.0.1:60001" }),
];
const FAILED_ELSEWHERE = [
  event(1500, 31, 1, 8, { address: OTHER }),
  event(1502, 31, 2, 8, { net_error: -102 }),
];
const FAILED_HERE = [
  event(2000, 30, 1, 9, { address_list: [SERVER] }),
  event(2000, 31, 1, 9, { address: SERVER }),
  event(2003, 31, 2, 9, { net_error: -104 }),
  event(2003, 30, 2, 9, { net_error: -104 }),
  // One whose error the log does not name.
  event(3000, 31, 1, 10, { address: SERVER }),
  event(3001, 31, 2, 10, { net_error: -999 }),
];
const OTHER_EVENTS = [event(500, 2, 1, 3, {})];

/** The text of a finished log: constants, then one event a line, then `]}`. */
function finishedLog(events) {
  const lines = events.map((e) => JSON.stringify(e)).join(",\n");
  return `{"constants":${JSON.stringify(constants)},\n"events": [\n${lines}]}\n`;
}
/** The text of a log whose browser stopped before finishing it, cut in its last event. */
function unfinishedLog(events) {
  const lines = events.map((e) => `${JSON.stringify(e)},\n`).join("");
  return `{"constants":${JSON.stringify(constants)},\n"events": [\n${lines}{"params":{"addr`;
}

const ALL = [...OTHER_EVENTS, ...SUCCEEDED, ...FAILED_ELSEWHERE, ...FAILED_HERE];
const at = (ms) => new Date(OFFSET + ms).toISOString();

describe("parseNetLog", () => {
  it("reads a finished log", () => {
    expect(parseNetLog(finishedLog(ALL))).toEqual({ constants, events: ALL });
  });

  it("mends an unfinished log as Chromium's viewer does, losing only the cut event", () => {
    expect(parseNetLog(unfinishedLog(ALL))).toEqual({ constants, events: ALL });
  });

  it("gives null for text that is not a log", () => {
    expect(parseNetLog("Logging is in progress writing data to:\n somewhere")).toBeNull();
  });
});

describe("failedConnects", () => {
  it("gives the failed connects to the address only, with their time, error and no local port", () => {
    expect(failedConnects(parseNetLog(finishedLog(ALL)), SERVER)).toEqual({
      outcome: "found",
      connects: [
        { time: at(2003), netError: -104, name: "ERR_CONNECTION_FAILED", localPort: null },
        { time: at(3001), netError: -999, name: null, localPort: null },
      ],
    });
  });

  it("tells each case where nothing is found apart", () => {
    const outcome = (events) => failedConnects(parseNetLog(finishedLog(events)), SERVER).outcome;
    expect(outcome([])).toBe("noEvents");
    expect(outcome(OTHER_EVENTS)).toBe("noConnectAttempts");
    expect(outcome([...SUCCEEDED, ...FAILED_ELSEWHERE])).toBe("noneToAddress");
    expect(failedConnects({ events: [] }, SERVER).outcome).toBe("unparseable");
  });

  it("prints nothing of another address", () => {
    const { connects } = failedConnects(parseNetLog(finishedLog(ALL)), SERVER);
    const printed = connects.map(describeFailedConnect).join("\n");
    expect(printed).not.toContain("10.9.8.7");
    expect(printed.split("\n")).toEqual([
      `${at(2003)} ERR_CONNECTION_FAILED (-104), local port not given`,
      `${at(3001)} net error -999, local port not given`,
    ]);
  });
});

describe("readNetLogs", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "e2e-netlog-test-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("has an exit code and message of its own for each outcome", () => {
    const cases = [
      [null, "missing"],
      ["not json at all", "unparseable"],
      [finishedLog([]), "noEvents"],
      [finishedLog(OTHER_EVENTS), "noConnectAttempts"],
      [finishedLog([...SUCCEEDED, ...FAILED_ELSEWHERE]), "noneToAddress"],
      [unfinishedLog(ALL), "found"],
    ];
    const codes = new Set();
    for (const [text, outcome] of cases) {
      const caseDir = join(dir, outcome);
      if (text !== null) {
        mkdirSync(caseDir);
        writeFileSync(join(caseDir, "worker-0-1.json"), text);
      }
      const { code, lines } = readNetLogs(caseDir, SERVER);
      expect(code).toBe(OUTCOMES[outcome].code);
      expect(lines[0]).toContain(OUTCOMES[outcome].message);
      codes.add(code);
    }
    expect(codes.size).toBe(cases.length);
  });

  it("exits with the most-read outcome of its logs, naming each", () => {
    writeFileSync(join(dir, "worker-0-1.json"), finishedLog(OTHER_EVENTS));
    writeFileSync(join(dir, "worker-1-2.json"), finishedLog(ALL));
    expect(readNetLogs(dir, SERVER)).toEqual({
      code: 0,
      lines: [
        "worker-0-1.json: events, but no connect attempt.",
        "worker-1-2.json: failed connects to the address.",
        `  ${at(2003)} ERR_CONNECTION_FAILED (-104), local port not given`,
        `  ${at(3001)} net error -999, local port not given`,
      ],
    });
  });
});

describe("serverAddressFrom", () => {
  it("takes the address from the server log's serving line", () => {
    expect(serverAddressFrom(`2026-12-05T16:00:00.000Z serving at http://${SERVER}\n`)).toBe(SERVER);
    expect(serverAddressFrom("connections: 1 open")).toBeNull();
  });
});
