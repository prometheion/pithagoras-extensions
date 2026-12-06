import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import express from "express";
import draum from "../src/server.ts";
import { DRAUM_VERSION } from "../src/versions.ts";
import { dataLayout, fakePortal, fakeSkap } from "./fakes.mts";

/** draum's server half under a faked portal, on skap's runtime as skap's half gives it: the skill in each chat, and its routes with their gates. */

/** draum as an install leaves it: installed.json from the pinned release, and the skill. */
function installed(data: string): string {
  const folder = path.join(data, "agent-files", "%40pithagoras%2Fdraum");
  mkdirSync(path.join(folder, "skills", "draum"), { recursive: true });
  writeFileSync(path.join(folder, "skills", "draum", "SKILL.md"), "---\nname: draum\n---\n");
  writeFileSync(path.join(folder, "installed.json"), JSON.stringify({ from: `draum@${DRAUM_VERSION}`, at: "2026-12-06T10:00:00.000Z", versions: { draum: DRAUM_VERSION } }));
  return folder;
}

async function serve(router: express.Router) {
  const server = http.createServer(express().use("/api/x/@pithagoras/draum", router));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  after(() => new Promise((resolve) => server.close(resolve)));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/x/@pithagoras/draum`;
  return {
    ask: async (route: string, init: RequestInit = {}) => {
      const answer = await fetch(`${at}${route}`, { ...init, headers: { origin: new URL(at).origin, ...init.headers } });
      return { status: answer.status, body: (await answer.json()) as any };
    },
  };
}

test("with draum and skap's runtime installed, every chat's pi is given the skill's folder; without either, nothing", async () => {
  const none = dataLayout();
  const bare = fakePortal(none.dataDir, fakeSkap().api);
  const stopBare = draum(bare.portal as never);
  assert.deepEqual(await bare.loadChat().fire("resources_discover"), []);
  stopBare();

  const { data, dataDir } = dataLayout();
  const folder = installed(data);
  const skap = fakeSkap();
  const fake = fakePortal(dataDir, skap.api);
  const stop = draum(fake.portal as never);
  assert.deepEqual(await fake.loadChat().fire("resources_discover"), [{ skillPaths: [path.join(folder, "skills")] }]);

  skap.set("missing");
  assert.deepEqual(await fake.loadChat().fire("resources_discover"), [], "skap's runtime removed takes draum's skill with it");
  assert.equal(fake.reloads(), 1, "the chats are loaded again, without the skill");
  stop();
});

test("the page is told the state, skap's runtime's, where draum is on PATH and the executor; only the primary person, from the portal's pages, changes it", async () => {
  const { data, dataDir, bin } = dataLayout();
  const folder = installed(data);
  const fake = fakePortal(dataDir, fakeSkap({ installed: false }).api, { executor: "container" });
  const stop = draum(fake.portal as never);
  after(stop);
  const { ask } = await serve(fake.portal.router);

  const state = await ask("/state");
  assert.equal(state.status, 200);
  assert.equal(state.body.phase, "ready");
  assert.equal(state.body.skap, "missing");
  assert.equal(state.body.command, path.join(bin, "draum"));
  assert.equal(state.body.executor, "container");
  assert.equal(state.body.folder, folder);

  const elsewhere = await ask("/remove", { method: "POST", headers: { origin: "http://evil.example" } });
  assert.equal(elsewhere.status, 403);
  fake.setPerson({ id: "c", name: "Cam", role: "colleague" });
  const colleague = await ask("/remove", { method: "POST" });
  assert.equal(colleague.status, 403);
  assert.equal(colleague.body.code, "not_primary");
  assert.equal(existsSync(folder), true);

  fake.setPerson({ id: "p", name: "Pat", role: "primary" });
  const removed = await ask("/remove", { method: "POST" });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.phase, "missing");
  assert.equal(existsSync(folder), false);
});
