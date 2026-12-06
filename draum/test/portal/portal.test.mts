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
import { addPortalPart } from "../../src/server/skill.ts";
import { DRAUM_VERSION } from "../../src/versions.ts";

/**
 * draum as Pithagoras runs it: its server half started by the portal's own extension host from its source, after
 * skap's (which it requires, from this repository's skap/), with what skap's half gives it, its routes behind the
 * portal's, and a real pi in a chat, run by the portal's session manager against a scripted model (core's
 * fake-model), offered the skill once draum and skap's runtime are there. Both are laid out as an install leaves them:
 * the install itself is tested end to end on a portal, not here. Against the Pithagoras this repository builds with:
 * scripts/pithagoras.sh, then PITHAGORAS_DIR=.pithagoras npm run test:portal.
 */

const DIR = process.env.PITHAGORAS_DIR;
if (!DIR || !existsSync(path.join(DIR, "core/server/dist/extension-host.js"))) {
  throw new Error("PITHAGORAS_DIR must name a Pithagoras checkout with core/server built: scripts/pithagoras.sh makes one");
}
const from = (file: string) => pathToFileURL(path.join(DIR, file)).href;

const { inProcessHome } = await import(from("core/server/test/server-harness.mjs"));
inProcessHome("draum-portal-");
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

const halfOf = (folder: string) => {
  const meta = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));
  return { name: meta.name as string, version: meta.version as string, file: path.join(folder, "src/server.ts"), rev: meta.version as string, requires: requiresOf(meta) };
};
/** Both halves, skap's at a revision: another is skap's half started again, and draum's with it, which builds on it. */
const both = (rev?: string) => [rev ? { ...halves.skap, rev } : halves.skap, halves.draum];
const halves = { skap: halfOf(path.resolve(import.meta.dirname, "../../../skap")), draum: halfOf(path.resolve(import.meta.dirname, "../..")) };

const server = http.createServer(express().use("/api/x", host.extensionRoutes));
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => {
  await host.stopServerHalves();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** A request of the portal's own pages, to one of the two: from the portal's origin. */
const ask = async (pkg: "skap" | "draum", route: string, init: RequestInit = {}) => {
  const answer = await fetch(`${origin}/api/x/%40pithagoras/${pkg}${route}`, { ...init, headers: { origin, ...init.headers } });
  return { status: answer.status, body: (await answer.json()) as any };
};

const files = path.join(realpathSync(process.env.DATA_DIR!), "agent-files");
const folders = { skap: path.join(files, "%40pithagoras%2Fskap"), draum: path.join(files, "%40pithagoras%2Fdraum") };
const skills = { skap: path.join(folders.skap, "skills", "skap", "SKILL.md"), draum: path.join(folders.draum, "skills", "draum", "SKILL.md") };

/**
 * skap's runtime and draum as their installs leave them, as far as the halves and pi read them: installed.json and the
 * skills. The halves read them as they start (only their own installs change them after), so they are started again.
 */
async function installed(rev: string) {
  mkdirSync(path.dirname(skills.skap), { recursive: true });
  writeFileSync(skills.skap, '---\nname: skap\ndescription: "Make 3D game assets as plain three.js files."\n---\n\n## 3D assets (skap)\n');
  writeFileSync(path.join(folders.skap, "installed.json"), JSON.stringify({ from: "skap@0.1.0", at: new Date().toISOString(), versions: { skap: "0.1.0" } }));
  // draum writes its own SKILL.md (`draum skill --install`); the half adds the portal's part after it.
  mkdirSync(path.dirname(skills.draum), { recursive: true });
  writeFileSync(skills.draum, "---\nname: draum\ndescription: Make games with the draum engine, a three.js engine shaped like Godot.\n---\n\n# draum\n");
  addPortalPart(skills.draum);
  writeFileSync(path.join(folders.draum, "installed.json"), JSON.stringify({ from: `draum@${DRAUM_VERSION}`, at: new Date().toISOString(), versions: { draum: DRAUM_VERSION } }));
  await host.syncServerHalves(both(rev));
  assert.equal(host.isServing("@pithagoras/draum"), true, String(host.serverFailure("@pithagoras/draum")));
}

/** What the model is sent in a new chat's first turn, as the portal's session manager runs it. */
async function firstTurn(): Promise<string> {
  const id = `draum-${Math.random().toString(36).slice(2)}`;
  db.createSession({ id, title: id, workspace: process.env.WORKSPACE_ROOT, executor: "host", kind: "task" });
  const before = model.requests.length;
  await sessions.prompt(id, "Make me a platformer");
  for (const end = Date.now() + 20_000; Date.now() < end && !(model.requests.length > before && db.getSession(id)?.status === "idle"); ) await delay(20);
  assert.ok(model.requests.length > before, `the chat's turn reached the model (${db.getSession(id)?.last_error ?? "no error"})`);
  return JSON.stringify(model.requests[before].messages);
}

test("draum waits for skap's extension, as its package.json requires, and starts once skap's half runs", async () => {
  await host.syncServerHalves([halves.draum]);
  assert.equal(host.isServing("@pithagoras/draum"), false);
  assert.match(String(host.serverFailure("@pithagoras/draum") ?? ""), /It needs @pithagoras\/skap \(\^0\.1\.0\)/);
  await host.syncServerHalves(both());
  assert.equal(host.isServing("@pithagoras/skap"), true, String(host.serverFailure("@pithagoras/skap")));
  assert.equal(host.isServing("@pithagoras/draum"), true, String(host.serverFailure("@pithagoras/draum")));
});

test("draum's page is told how draum stands, and skap's runtime, which skap's half gives it", async () => {
  const state = await ask("draum", "/state");
  assert.equal(state.status, 200);
  assert.equal(state.body.phase, "missing");
  assert.equal(state.body.skap, "missing");
  assert.equal(state.body.folder, folders.draum);
  assert.equal(state.body.command, path.join(path.resolve(process.env.BIN_DIR!), "draum"));
});

test("with both installed, a chat's agent is offered draum's skill and skap's, and draum's page says skap's runtime is ready", async () => {
  assert.ok(!(await firstTurn()).includes(skills.draum));
  await installed("installed");
  assert.equal((await ask("draum", "/state")).body.skap, "ready");
  const said = await firstTurn();
  assert.ok(said.includes(skills.draum), "pi lists draum's skill");
  assert.ok(said.includes(skills.skap), "and skap's");
  assert.match(said, /Make games with the draum engine/);
});

test("skap's runtime removed on skap's page takes draum's skill with it, and draum's page says so", async () => {
  await installed("installed again");
  const removed = await ask("skap", "/remove", { method: "POST" });
  assert.equal(removed.status, 200);
  const state = await ask("draum", "/state");
  assert.equal(state.body.skap, "missing");
  assert.equal(state.body.phase, "ready", "draum itself is still installed");
  const said = await firstTurn();
  assert.ok(!said.includes(skills.draum) && !said.includes(skills.skap));
});
