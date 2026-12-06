import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import express from "express";
import skap from "../src/server.ts";
import type { SkapApi } from "../../shared/skap-api.ts";
import { SKAP_VERSION } from "../src/versions.ts";
import { dataLayout, fakePortal } from "./fakes.mts";

/** skap's server half under a faked portal: the skill in each chat, what it gives draum, and its routes with their gates. */

/** A runtime as an install leaves it: installed.json from the pinned release, and the skill. */
function installed(data: string): string {
  const folder = path.join(data, "agent-files", "%40pithagoras%2Fskap");
  mkdirSync(path.join(folder, "skills", "skap"), { recursive: true });
  writeFileSync(path.join(folder, "skills", "skap", "SKILL.md"), "---\nname: skap\n---\n");
  writeFileSync(path.join(folder, "installed.json"), JSON.stringify({ from: `skap@${SKAP_VERSION}`, at: "2026-12-06T10:00:00.000Z", versions: { skap: SKAP_VERSION } }));
  return folder;
}

async function serve(router: express.Router) {
  const server = http.createServer(express().use("/api/x/@pithagoras/skap", router));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  after(() => new Promise((resolve) => server.close(resolve)));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/x/@pithagoras/skap`;
  return {
    at,
    ask: async (route: string, init: RequestInit = {}) => {
      const answer = await fetch(`${at}${route}`, { ...init, headers: { origin: new URL(at).origin, ...init.headers } });
      return { status: answer.status, body: (await answer.json()) as any };
    },
  };
}

test("with the runtime installed, every chat's pi is given the skill's folder; without it, nothing", async () => {
  const none = dataLayout();
  const bare = fakePortal(none.dataDir);
  const stopBare = skap(bare.portal as never);
  assert.deepEqual(await bare.loadChat().fire("resources_discover"), []);
  stopBare();

  const { data, dataDir } = dataLayout();
  const folder = installed(data);
  const fake = fakePortal(dataDir);
  const stop = skap(fake.portal as never);
  assert.deepEqual(await fake.loadChat().fire("resources_discover"), [{ skillPaths: [path.join(folder, "skills")] }]);
  stop();
});

test("draum is given the runtime: its state, its environment and its browser", () => {
  const { data, dataDir } = dataLayout();
  installed(data);
  const fake = fakePortal(dataDir);
  const stop = skap(fake.portal as never);
  const api = fake.provided("@pithagoras/draum") as SkapApi;
  assert.equal(api.usable(), true);
  assert.equal(api.state().phase, "ready");
  assert.ok(api.env().PLAYWRIGHT_BROWSERS_PATH.endsWith(path.join("%40pithagoras%2Fskap", "browsers")));
  assert.equal(typeof api.browserFor, "function");
  stop();
});

test("the page is told the state, where skap is on PATH and the executor; only the primary person, from the portal's pages, changes it", async () => {
  const { data, dataDir, bin } = dataLayout();
  const folder = installed(data);
  const fake = fakePortal(dataDir, { executor: "container" });
  const stop = skap(fake.portal as never);
  after(stop);
  const { ask } = await serve(fake.portal.router);

  const state = await ask("/state");
  assert.equal(state.status, 200);
  assert.equal(state.body.phase, "ready");
  assert.equal(state.body.command, path.join(bin, "skap"));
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
  assert.equal(fake.reloads(), 1, "the chats are loaded again, without the skill");
});
