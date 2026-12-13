import { after, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import express from "express";

/**
 * Nerve as a portal runs it: its server half started by Pithagoras' own extension host, after Docker for extensions'
 * (which it requires), each from its package as the portal reads it, with Docker speaking to the daemon of Pithagoras'
 * own tests (extensions/docker/test/fake-docker.ts), never to one on the machine. Its routes are served as the portal
 * serves an extension's, under /api/x/@pithagoras/nerve.
 *
 * What the tests look at is what the half says before anything stands set up -- the status, the settings, the gates --
 * and none of them needs a network or a center.
 *
 * Needs a Pithagoras checkout at the version this extension is built for, with its server built:
 * `scripts/pithagoras.sh` makes one in .pithagoras/, and `PITHAGORAS_DIR` names it.
 */

const DIR = process.env.PITHAGORAS_DIR;
if (!DIR || !existsSync(path.join(DIR, "core/server/dist/extension-host.js"))) {
  throw new Error("PITHAGORAS_DIR must name a Pithagoras checkout with core/server built: scripts/pithagoras.sh makes one");
}
const from = (file: string) => pathToFileURL(path.join(DIR, file)).href;

const { inProcessHome } = await import(from("core/server/test/server-harness.mjs"));
inProcessHome("flair-nerve-portal-");
process.env.PORTAL_PASSWORD = "";
process.env.PORTAL_ALLOW_NO_PASSWORD = "1";

/** Where the half keeps its settings, so that the test reads them. */
const dataDir = mkdtempSync(path.join(os.tmpdir(), "nerve-portal-data-"));
process.env.PITHAGORAS_NERVE_DATA_DIR = dataDir;

const { fakeDocker } = await import(from("extensions/docker/test/fake-docker.ts"));
const docker = await fakeDocker();
process.env.DOCKER_SOCKET = docker.socket;

const host = await import(from("core/server/dist/extension-host.js"));
const db = await import(from("core/server/dist/db.js"));
db.getDb();
const { requiresOf } = await import(from("core/server/dist/extension-ui.js"));
const halfOf = (folder: string, file: string) => {
  const meta = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));
  return { name: meta.name as string, version: meta.version as string, file: path.join(folder, file), rev: meta.version as string, requires: requiresOf(meta) };
};
const halves = { docker: halfOf(path.join(DIR, "extensions/docker"), "src/server.ts"), nerve: halfOf(path.resolve(import.meta.dirname, "../.."), "src/server.ts") };

const app = express().use("/api/x", host.extensionRoutes);
app.use((req, res) => res.status(404).json({ no: `a route here, as the portal gives one: ${req.method} ${req.path}` }));
const portal = http.createServer(app);
portal.listen(0, "127.0.0.1");
await once(portal, "listening");
const origin = `http://127.0.0.1:${(portal.address() as AddressInfo).port}`;
const at = `${origin}/api/x/%40pithagoras/nerve`;

after(async () => {
  await host.stopServerHalves();
  http.globalAgent.destroy();
  portal.closeAllConnections();
  portal.close();
  rmSync(dataDir, { recursive: true, force: true });
  await docker.close();
});

const get = (route: string, headers: Record<string, string> = {}) => fetch(`${at}${route}`, { headers });
const post = (route: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(`${at}${route}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("it waits for Docker for extensions, as its package.json requires, and starts once Docker's half runs", async () => {
  await host.syncServerHalves([halves.nerve]);
  assert.equal(host.isServing("@pithagoras/nerve"), false);
  assert.match(String(host.serverFailure("@pithagoras/nerve") ?? ""), /It needs pithagoras-docker/);
  await host.syncServerHalves([halves.docker, halves.nerve]);
  for (let i = 0; i < 300 && !(host.isServing("pithagoras-docker") && host.isServing("@pithagoras/nerve")); i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(host.isServing("pithagoras-docker"), true);
  assert.equal(host.isServing("@pithagoras/nerve"), true);
});

test("nothing set up yet: the status says so, and the settings are the defaults", async () => {
  const s = (await (await get("/status")).json()) as any;
  assert.equal(s.setup, false);
  assert.equal(s.container, "absent");
  assert.deepEqual(s.nodes, []);
  assert.deepEqual(s.sessions, []);
  const settings = (await (await get("/settings")).json()) as any;
  assert.equal(settings.name, "pithagoras");
  assert.equal(settings.ownerTokenSet, false);
  assert.equal(settings.harnessTokenSet, false);
  assert.equal(settings.version, "");
});

test("only the portal's own pages change anything; anyone may read", async () => {
  assert.equal((await post("/settings", { name: "someone-else" }, { origin: "http://elsewhere.example" })).status, 403);
  assert.equal((await post("/settings", { name: "someone-else" })).status, 403, "no origin, no same-origin mark");
  assert.equal((await get("/status", { origin: "http://elsewhere.example" })).status, 200);
  const saved = await post("/settings", { name: "my-center" }, { origin });
  assert.equal(saved.status, 200);
  const settings = (await (await get("/settings")).json()) as any;
  assert.equal(settings.name, "my-center");
});

test("the addresses are http or https, or they are refused: an href takes no javascript:", async () => {
  // The dashboard and public URLs go into an href in the panel: a javascript: URL would run script in the portal's
  // origin when it is clicked, in every person's panel.
  assert.equal((await post("/settings", { dashboardUrl: "javascript:alert(1)" }, { origin })).status, 400);
  assert.equal((await post("/settings", { publicUrl: "javascript:alert(1)" }, { origin })).status, 400);
  assert.equal((await post("/settings", { dashboardUrl: "data:text/html,<script>" }, { origin })).status, 400);
  const saved = await post("/settings", { dashboardUrl: "https://nerve.home:7480" }, { origin });
  assert.equal(saved.status, 200);
  const settings = (await (await get("/settings")).json()) as any;
  assert.equal(settings.dashboardUrl, "https://nerve.home:7480");
});

test("a version pin is a tag or it is refused, and a tag stands as saved", async () => {
  // A pin that is no tag is said so as it is saved, not only where the center is taken.
  assert.equal((await post("/settings", { version: 'x" ; rm -rf / ; "' }, { origin })).status, 400);
  const saved = await post("/settings", { version: "pre3-v0.1.0" }, { origin });
  assert.equal(saved.status, 200);
  const settings = (await (await get("/settings")).json()) as any;
  assert.equal(settings.version, "pre3-v0.1.0");
});
