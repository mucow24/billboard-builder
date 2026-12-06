/**
 * The e2e server's connection log (B30 in docs/reviews/bug-followups.md):
 * counts the server's connections and records each socket error through
 * `note`, with the client's port so that a failed request can be matched to
 * its connection, and the requests that were slow to answer. scripts/e2e-server.mjs
 * attaches both to Vite's preview server.
 */

/**
 * Watches `httpServer`'s connections. Returns the live counts (open now, the
 * most open at once, all so far), which the server logs every 10 s.
 */
export function watchConnections(httpServer, note) {
  const counts = { open: 0, peak: 0, total: 0 };
  // A socket's remotePort is read from its handle, which is gone once the
  // socket is destroyed, and a reset (ECONNRESET) is reported only after
  // that: the port is kept from when the connection came in (B39).
  const clientPorts = new WeakMap();
  httpServer.on("connection", (socket) => {
    counts.open++;
    counts.total++;
    counts.peak = Math.max(counts.peak, counts.open);
    clientPorts.set(socket, socket.remotePort);
    socket.once("close", () => counts.open--);
  });
  // Vite's own clientError listener answers or drops the socket; this one only records.
  httpServer.on("clientError", (error, socket) => {
    const port = clientPorts.get(socket) ?? socket.remotePort;
    note(`socket error ${error.code ?? error.message} (client port ${port}); ${counts.open} open, ${counts.total} so far`);
  });
  return counts;
}

/**
 * Records through `note` each request that took longer than `slowMs` from
 * arriving to its response being sent or its connection closing (B35: a start-up
 * that runs out of time with the server slow to answer, or with it prompt).
 */
export function watchSlowRequests(httpServer, note, slowMs = 1000) {
  httpServer.on("request", (request, response) => {
    const start = performance.now();
    const port = request.socket.remotePort;
    response.once("close", () => {
      const ms = performance.now() - start;
      if (ms <= slowMs) return;
      const path = (request.url ?? "").split("?")[0];
      const outcome = response.writableFinished ? `${response.statusCode}` : "not finished";
      note(`slow request ${Math.round(ms)} ms: ${request.method} ${path} ${outcome} (client port ${port})`);
    });
  });
}
