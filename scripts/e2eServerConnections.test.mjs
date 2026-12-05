// @vitest-environment node
/**
 * The e2e server's connection log (scripts/e2eServerConnections.mjs), on a
 * plain Node HTTP server and real sockets on the loopback address.
 */
import { createServer } from "node:http";
import { connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("watchSlowRequests", () => {
  let slowServer;
  let slowNotes;

  beforeEach(async () => {
    slowNotes = [];
    // /slow answers after 120 ms, /hang never, the rest at once.
    slowServer = createServer((request, response) => {
      if (request.url === "/hang") return;
      setTimeout(() => response.end("ok"), request.url.startsWith("/slow") ? 120 : 0);
    });
    watchSlowRequests(slowServer, (line) => slowNotes.push(line), 60);
    await new Promise((resolve) => slowServer.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async () => {
    slowServer.closeAllConnections();
    await new Promise((resolve) => slowServer.close(resolve));
  });

  const url = (path) => `http://127.0.0.1:${slowServer.address().port}${path}`;

  it("records a request slower than the limit, with its path, status and client port, and not a quick one", async () => {
    await (await fetch(url("/quick"))).text();
    await (await fetch(url("/slow?x=1"))).text();
    await until(() => slowNotes.length > 0);
    expect(slowNotes).toHaveLength(1);
    expect(slowNotes[0]).toMatch(/^slow request \d+ ms: GET \/slow 200 \(client port \d+\)$/);
  });

  it("records a request whose connection closed before it was answered", async () => {
    const controller = new AbortController();
    const pending = fetch(url("/hang"), { signal: controller.signal }).catch(() => "aborted");
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
    expect(await pending).toBe("aborted");
    await until(() => slowNotes.length > 0);
    expect(slowNotes[0]).toMatch(/^slow request \d+ ms: GET \/hang not finished \(client port \d+\)$/);
  });
});
