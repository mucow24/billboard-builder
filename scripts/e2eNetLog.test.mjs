// @vitest-environment node
/**
 * The network-log reader (scripts/e2eNetLog.mjs), on a small hand-made log in
 * Chromium's format: never on a real one.
 */
import { describe, expect, it } from "vitest";
import { describeFailedConnect, failedConnects, parseNetLog, serverAddressFrom } from "./e2eNetLog.mjs";

const SERVER = "127.0.0.1:51290";
const OTHER = "10.9.8.7:3128";

const constants = {
  logEventTypes: { TCP_CONNECT: 30, TCP_CONNECT_ATTEMPT: 31, SOCKET_IN_USE: 40 },
  logEventPhase: { PHASE_NONE: 0, PHASE_BEGIN: 1, PHASE_END: 2 },
  netError: { ERR_CONNECTION_REFUSED: -102, ERR_CONNECTION_FAILED: -104 },
  timeTickOffset: "1796400000000",
};
const event = (time, type, phase, source, params) => ({ time: String(time), type, phase, source: { id: source, type: 8 }, params });

const events = [
  // A connect to the server that succeeds.
  event(1000, 31, 1, 7, { address: SERVER }),
  event(1001, 31, 2, 7, { source_address: "127.0.0.1:60001" }),
  // One to another address that fails: never printed.
  event(1500, 31, 1, 8, { address: OTHER }),
  event(1502, 31, 2, 8, { net_error: -102, os_error: 10061 }),
  // One to the server that fails, with a local port.
  event(2000, 31, 1, 9, { address: SERVER }),
  event(2003, 31, 2, 9, { net_error: -104, os_error: 10048, source_address: "127.0.0.1:60002" }),
  // An event of another type on the same source.
  event(2004, 40, 0, 9, { address: SERVER }),
  // One to the server that fails with an error the log does not name, and no port.
  event(3000, 31, 1, 10, { address: SERVER }),
  event(3001, 31, 2, 10, { net_error: -999 }),
];

/** The log as Chromium writes it: the constants, then one event to a line. */
const finished = `{"constants": ${JSON.stringify(constants)},\n"events": [\n${events.map((e) => JSON.stringify(e)).join(",\n")}\n]}\n`;

describe("parseNetLog", () => {
  it("reads the constants and every event of a finished log", () => {
    const log = parseNetLog(finished);
    expect(log.constants).toEqual(constants);
    expect(log.events).toHaveLength(events.length);
  });

  it("reads what an unfinished log holds, without its cut last line", () => {
    const cut = finished.slice(0, finished.lastIndexOf('{"time":"3001"') + 20);
    expect(parseNetLog(cut).events).toHaveLength(events.length - 1);
  });

  it("reads nothing from text that is not a log", () => {
    expect(parseNetLog("not a log")).toEqual({ constants: null, events: [] });
  });
});

describe("failedConnects", () => {
  it("gives only the failed connects to the server, with their time, errors and local port", () => {
    expect(failedConnects(parseNetLog(finished), SERVER)).toEqual([
      {
        time: new Date(1796400000000 + 2003).toISOString(),
        netError: -104,
        name: "ERR_CONNECTION_FAILED",
        osError: 10048,
        localPort: 60002,
      },
      { time: new Date(1796400000000 + 3001).toISOString(), netError: -999, name: null, osError: null, localPort: null },
    ]);
  });

  it("prints nothing of another address", () => {
    const printed = failedConnects(parseNetLog(finished), SERVER).map(describeFailedConnect).join("\n");
    expect(printed).not.toContain("10.9.8.7");
    expect(printed).not.toContain("3128");
    expect(printed.split("\n")).toEqual([
      `${new Date(1796400000000 + 2003).toISOString()} ERR_CONNECTION_FAILED (-104), system error 10048, local port 60002`,
      `${new Date(1796400000000 + 3001).toISOString()} net error -999, local port not given`,
    ]);
  });
});

describe("serverAddressFrom", () => {
  it("takes the address from the server log's serving line", () => {
    expect(serverAddressFrom(`2026-12-05T16:00:00.000Z serving at http://${SERVER}\n`)).toBe(SERVER);
    expect(serverAddressFrom("connections: 1 open")).toBeNull();
  });
});
