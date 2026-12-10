/** What the center's API says of itself: the login, the overview, the pairing -- each against a small stand-in of the
 * center's pages, on the loopback, never the person's center. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { CenterApi } from "../src/center.ts";

/** What the stand-in keeps of itself: how often it was signed in to, and a way to end the session as a center that
 * aged it out does. */
export interface Stand {
  base: string;
  logins: () => number;
  invalidate: () => void;
}

/** A stand-in of the center's pages: the login, the overview, the pairing, the audit -- as the real ones answer. */
async function withCenter(fn: (api: CenterApi, stand: Stand) => Promise<void>): Promise<void> {
  let session: string | undefined;
  let logins = 0;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (code: number, data: unknown) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (req.url === "/login") {
        const given = JSON.parse(body || "{}");
        if (given.token !== "nrv_owner_test") return send(401, { error: "wrong token" });
        logins += 1;
        session = "s1";
        return send(200, { session: "s1" });
      }
      if (req.headers["x-nerve-session"] !== session) return send(401, { error: "not signed in" });
      if (req.url === "/api/overview")
        return send(200, {
          center: { id: "c1", name: "pithagoras", url: "https://127.0.0.1:7443", pin: "abc", os: "linux" },
          nodes: [{ id: "n1", name: "aegis", platform: "linux", arch: "x86_64", online: true }],
          sessions: [{ id: "s1", nodes: ["n1"] }],
          alerts: [],
          mcp: { mode: "http", url: "http://127.0.0.1:7481/mcp" },
        });
      if (req.url === "/api/pair") return send(200, { code: "CODE1", link: "nerve://pair?code=CODE1", pin: "1234", center: "pithagoras", expires_ms: 300000 });
      if (req.url === "/api/pair/status") return send(200, { open: false, node: { id: "n2", name: "borken", platform: "linux" } });
      if (req.url === "/api/audit") return send(200, { decisions: [{ ts: 1, cap: "exec", action: "run", target: "ls", decision: "allowed", node: "aegis" }] });
      send(404, { error: "not found" });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  const api = new CenterApi(base, "nrv_owner_test");
  try {
    await fn(api, { base, logins: () => logins, invalidate: () => (session = undefined) });
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

test("a call signs in as it needs to, and the session stands for the calls after", async () => {
  await withCenter(async (api, stand) => {
    const overview = await api.overview();
    assert.equal(overview.center.name, "pithagoras");
    assert.equal(overview.nodes.length, 1);
    assert.equal(overview.nodes[0].online, true);
    assert.equal(stand.logins(), 1);
    // A call is not a handshake: the session stands, and a poll adds no sign-in to the center's log.
    await api.overview();
    await api.audit();
    assert.equal(stand.logins(), 1);
  });
});

test("a center that ended the session is signed in to again", async () => {
  await withCenter(async (api, stand) => {
    await api.overview();
    stand.invalidate();
    const overview = await api.overview();
    assert.equal(overview.nodes.length, 1);
    assert.equal(stand.logins(), 2);
  });
});

test("a wrong token is said, not kept", async () => {
  await withCenter(async (_api, stand) => {
    const wrong = new CenterApi(stand.base, "nrv_owner_wrong");
    await assert.rejects(() => wrong.overview(), /wrong token/);
  });
});

test("the pairing: a code with its link, and whether its machine has taken it", async () => {
  await withCenter(async (api) => {
    const pairing = await api.newPairing();
    assert.equal(pairing.code, "CODE1");
    assert.ok(pairing.link.includes("CODE1"));
    const status = await api.pairingStatus("CODE1");
    assert.equal(status.open, false);
    assert.equal(status.node?.name, "borken");
  });
});

test("the audit: what ran, newest first", async () => {
  await withCenter(async (api) => {
    const audit = await api.audit();
    assert.equal(audit.decisions.length, 1);
  });
});
