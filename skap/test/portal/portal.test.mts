import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import express from "express";
import { skillText } from "../../src/server/skill.ts";
import { SKAP_VERSION } from "../../src/versions.ts";

/**
 * skap as Pithagoras runs it: its server half started by the portal's own extension host from its source, its routes
 * behind the portal's, and a real pi in a chat, run by the portal's session manager against a scripted model (core's
 * fake-model), offered the skill once the runtime is there. The runtime here is laid out as an install leaves it: the
 * install itself (npm, Playwright, apt) is tested end to end on a portal, not here. Against the Pithagoras this
 * repository builds with: scripts/pithagoras.sh, then PITHAGORAS_DIR=.pithagoras npm run test:portal.
 */

const DIR = process.env.PITHAGORAS_DIR;
if (!DIR || !existsSync(path.join(DIR, "core/server/dist/extension-host.js"))) {
  throw new Error("PITHAGORAS_DIR must name a Pithagoras checkout with core/server built: scripts/pithagoras.sh makes one");
}
const from = (file: string) => pathToFileURL(path.join(DIR, file)).href;

const { inProcessHome } = await import(from("core/server/test/server-harness.mjs"));
inProcessHome("skap-portal-");
process.env.PORTAL_PASSWORD = "";
process.env.PORTAL_ALLOW_NO_PASSWORD = "1";
process.env.EXECUTOR = "host";
mkdirSync(process.env.PI_CODING_AGENT_DIR!, { recursive: true });

const { fakeModel } = await import(from("core/server/test/fake-model.mjs"));
const model = await fakeModel(() => "Done.");
writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR!, "models.json"), JSON.stringify(model.models()));

const host = await import(from("core/server/dist/extension-host.js"));
const db = await import(from("core/server/dist/db.js"));
const { sessions } = await import(from("core/server/dist/session-manager.js"));
const { requiresOf } = await import(from("core/server/dist/extension-ui.js"));
db.getDb();
db.setSettings({ ...db.getSettings(), provider: "fake", model: "m" });

const PACKAGE = path.resolve(import.meta.dirname, "../..");
const meta = JSON.parse(readFileSync(path.join(PACKAGE, "package.json"), "utf8"));
/** The half, at a revision: another revision is the half started again, as an update of the package starts it. */
const half = (rev = meta.version) => ({ name: meta.name, version: meta.version, file: path.join(PACKAGE, "src/server.ts"), rev, requires: requiresOf(meta) });
await host.syncServerHalves([half()]);

const server = http.createServer(express().use("/api/x", host.extensionRoutes));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const at = `${origin}/api/x/%40pithagoras/skap`;
after(async () => {
  await host.stopServerHalves();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** A request of the portal's own pages: from its origin. */
const ask = async (route: string, init: RequestInit = {}) => {
  const answer = await fetch(`${at}${route}`, { ...init, headers: { origin, ...init.headers } });
  return { status: answer.status, body: (await answer.json()) as any };
};

/** Where an install of the runtime is, and its skill. */
const folder = path.join(realpathSync(process.env.DATA_DIR!), "agent-files", "%40pithagoras%2Fskap");
const skillFile = path.join(folder, "skills", "skap", "SKILL.md");

/**
 * The runtime as an install leaves it, as far as the half and pi read it: installed.json and the skill. The half reads
 * them as it starts (only its own install changes them after), so it is started again on them.
 */
async function installed(rev: string) {
  mkdirSync(path.dirname(skillFile), { recursive: true });
  writeFileSync(skillFile, skillText("## 3D assets (skap)\n\nAssets are `<name>.asset.js` files.\n", SKAP_VERSION));
  writeFileSync(path.join(folder, "installed.json"), JSON.stringify({ from: `skap@${SKAP_VERSION}`, at: new Date().toISOString(), versions: { skap: SKAP_VERSION } }));
  await host.syncServerHalves([half(rev)]);
  assert.equal(host.isServing("@pithagoras/skap"), true, String(host.serverFailure("@pithagoras/skap")));
}

/** What the model is sent in a new chat's first turn, as the portal's session manager runs it. */
async function firstTurn(): Promise<string> {
  const id = `skap-${Math.random().toString(36).slice(2)}`;
  db.createSession({ id, title: id, workspace: process.env.WORKSPACE_ROOT, executor: "host", kind: "task" });
  const before = model.requests.length;
  await sessions.prompt(id, "Make me a crate");
  for (const end = Date.now() + 20_000; Date.now() < end && !(model.requests.length > before && db.getSession(id)?.status === "idle"); ) await delay(20);
  assert.ok(model.requests.length > before, `the chat's turn reached the model (${db.getSession(id)?.last_error ?? "no error"})`);
  return JSON.stringify(model.requests[before].messages);
}

test("the portal's host starts skap's half, and its page is told that the runtime is not installed, where skap goes on PATH", async () => {
  assert.equal(host.isServing("@pithagoras/skap"), true, String(host.serverFailure("@pithagoras/skap")));
  const state = await ask("/state");
  assert.equal(state.status, 200);
  assert.equal(state.body.phase, "missing");
  assert.equal(state.body.folder, folder);
  assert.equal(state.body.command, path.join(path.resolve(process.env.BIN_DIR!), "skap"));
  assert.equal(state.body.executor, "host");
  assert.equal(state.body.wanted, `skap@${SKAP_VERSION}`);
});

test("a chat's agent is offered the skap skill, by its name and what it is for, once the runtime is there, and not before", async () => {
  assert.ok(!(await firstTurn()).includes(skillFile), "no runtime, no skill");
  await installed("installed");
  assert.equal((await ask("/state")).body.phase, "ready");
  const said = await firstTurn();
  assert.ok(said.includes(skillFile), "pi lists the skill's file");
  assert.match(said, /Make 3D game assets as plain three\.js files/, "with the description pi read from its frontmatter");
});

test("only the portal's own pages remove the runtime; once removed, a new chat is offered no skill", async () => {
  await installed("installed again");
  const elsewhere = await ask("/remove", { method: "POST", headers: { origin: "http://elsewhere.example" } });
  assert.equal(elsewhere.status, 403);
  assert.equal(existsSync(folder), true);
  const removed = await ask("/remove", { method: "POST" });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.phase, "missing");
  assert.equal(existsSync(folder), false);
  assert.ok(!(await firstTurn()).includes(skillFile));
});
