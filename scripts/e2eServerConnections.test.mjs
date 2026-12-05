// @vitest-environment node
/**
 * The e2e server's connection log (scripts/e2eServerConnections.mjs), on a
 * plain Node HTTP server and real sockets on the loopback address.
 */
import { createServer, get as httpGet } from "node:http";
import { connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchConnections, watchSlowRequests } from "./e2eServerConnections.mjs";

let server;
let notes;
let counts;
let noted;

beforeEach(async () => {
  notes = [];
  let wake = () => {};
  noted = () => new Promise((resolve) => (wake = resolve));
  server = createServer((_request, response) => response.end("ok"));
  counts = watchConnections(server, (line) => {
    notes.push(line);
    wake();
  });
  // Vite's preview server drops a socket that errs; so does this one.
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** A client connected to the server, once the server has counted it. */
async function client() {
  const before = counts.total;
  const socket = connect(server.address().port, "127.0.0.1");
  socket.on("error", () => {});
  await new Promise((resolve) => socket.once("connect", resolve));
  await until(() => counts.total > before);
  return socket;
}

async function until(condition) {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5));
}

describe("watchConnections", () => {
  // B39: the reset socket is already destroyed when the error is reported,
  // and a destroyed socket no longer knows its remote port.
  it("names the client port of a connection reset in the middle of a request", async () => {
    const socket = await client();
    const port = socket.localPort;
    socket.write("GET / HTTP/1.1\r\nHost: test\r\n");
    const next = noted();
    socket.resetAndDestroy();
    await next;
    expect(notes).toEqual([`socket error ECONNRESET (client port ${port}); 1 open, 1 so far`]);
  });

  it("names the client port of a request the server cannot parse", async () => {
    const socket = await client();
    const port = socket.localPort;
    const next = noted();
    socket.write("NOT HTTP\r\n\r\n");
    await next;
    expect(notes).toEqual([`socket error HPE_INVALID_METHOD (client port ${port}); 1 open, 1 so far`]);
  });

  it("counts open connections, the most open at once and all so far", async () => {
    const first = await client();
    const second = await client();
    expect(counts).toEqual({ open: 2, peak: 2, total: 2 });
    first.destroy();
    await until(() => counts.open === 1);
    const third = await client();
    expect(counts).toEqual({ open: 2, peak: 2, total: 3 });
    second.destroy();
    third.destroy();
    await until(() => counts.open === 0);
    expect(counts).toEqual({ open: 0, peak: 2, total: 3 });
  });
});

// The clock is the test's own: performance.now is stubbed and moved by the
// server's answer, so each request's time is set rather than measured, and a
// stalled event loop cannot change what is recorded.
describe("watchSlowRequests", () => {
  let slowServer;
  let slowNotes;
  let clock;
  let arrived;
  let closed;

  beforeEach(async () => {
    slowNotes = [];
    arrived = new Set();
    closed = new Set();
    clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    slowServer = createServer();
    // Attached before the answer below, so it reads the clock first.
    watchSlowRequests(slowServer, (line) => slowNotes.push(line), 1000);
    // /slow takes 1,500 ms of the clock to answer, /quick none, /hang never answers.
    slowServer.on("request", (request, response) => {
      const path = request.url.split("?")[0];
      arrived.add(path);
      // After the watcher's own listener: it has written its note by then.
      response.once("close", () => closed.add(path));
      if (path === "/hang") return;
      if (path === "/slow") clock += 1500;
      response.end("ok");
    });
    await new Promise((resolve) => slowServer.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    slowServer.closeAllConnections();
    await new Promise((resolve) => slowServer.close(resolve));
  });

  /** Sends a GET for `path` with Node's own client, which reads no clock of the test's. */
  function send(path) {
    const request = httpGet({ host: "127.0.0.1", port: slowServer.address().port, path, agent: false });
    request.on("error", () => {});
    request.on("response", (response) => response.resume());
    return request;
  }

  it("records a request slower than the limit, with its path, status and client port, and not a quick one", async () => {
    send("/quick");
    await until(() => closed.has("/quick"));
    expect(slowNotes).toEqual([]);
    send("/slow?x=1");
    await until(() => closed.has("/slow"));
    expect(slowNotes).toEqual([expect.stringMatching(/^slow request 1500 ms: GET \/slow 200 \(client port \d+\)$/)]);
  });

  it("records a request whose connection closed before it was answered", async () => {
    const request = send("/hang");
    await until(() => arrived.has("/hang"));
    clock += 1500;
    request.destroy();
    await until(() => closed.has("/hang"));
    expect(slowNotes).toEqual([expect.stringMatching(/^slow request 1500 ms: GET \/hang not finished \(client port \d+\)$/)]);
  });
});
