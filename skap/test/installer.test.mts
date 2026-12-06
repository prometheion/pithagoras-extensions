import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Installer, readInstalled } from "../../shared/installer.ts";
import { scratch } from "./fakes.mts";

/** The install state shared by skap and draum (shared/installer.ts). */

const installer = (folder: string, steps: (step: { line(text: string): void; signal: AbortSignal }) => Promise<Record<string, string>>, wanted = "skap@0.1.0") => {
  const phases: string[] = [];
  let removed = 0;
  const made = new Installer({
    folder,
    wanted,
    install: steps,
    removed: () => void removed++,
    changed: () => phases.push(made.state().phase),
  });
  return { made, phases, removed: () => removed };
};

test("nothing installed is missing; an install writes installed.json last and is ready", async () => {
  const folder = path.join(scratch(), "agent");
  const { made, phases } = installer(folder, async ({ line }) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "tool"), "");
    line("working");
    return { skap: "0.1.0" };
  });
  assert.equal(made.state().phase, "missing");
  assert.equal(made.usable(), false);
  await made.install();
  assert.deepEqual(phases, ["installing", "ready"]);
  assert.equal(made.usable(), true);
  const state = made.state();
  assert.equal(state.installed?.from, "skap@0.1.0");
  assert.deepEqual(state.installed?.versions, { skap: "0.1.0" });
  assert.deepEqual(state.log, ["working", "Installed."]);
  assert.deepEqual(readInstalled(folder), state.installed);
});

test("an install made from another spec than is wanted now is outdated and still usable", async () => {
  const folder = path.join(scratch(), "agent");
  mkdirSync(folder);
  writeFileSync(path.join(folder, "installed.json"), JSON.stringify({ from: "skap@0.0.9", at: "2026-12-01T00:00:00.000Z", versions: { skap: "0.0.9" } }));
  const { made } = installer(folder, async () => ({}));
  assert.equal(made.state().phase, "outdated");
  assert.equal(made.usable(), true);
});

test("a folder an install left without installed.json is missing, and the next install starts it anew", async () => {
  const folder = path.join(scratch(), "agent");
  mkdirSync(folder);
  writeFileSync(path.join(folder, "left-over"), "");
  const { made } = installer(folder, async () => {
    assert.equal(existsSync(path.join(folder, "left-over")), false, "the folder is emptied first");
    mkdirSync(folder, { recursive: true });
    return {};
  });
  assert.equal(made.state().phase, "missing");
  await made.install();
  assert.equal(made.state().phase, "ready");
});

test("a failed install says why, keeps its lines, and is not usable", async () => {
  const folder = path.join(scratch(), "agent");
  const { made, phases } = installer(folder, async ({ line }) => {
    line("downloading");
    throw new Error("apt-get exited with 100:\nE: Unable to locate package libnss3");
  });
  await made.install();
  assert.deepEqual(phases, ["installing", "failed"]);
  const state = made.state();
  assert.equal(state.error, "apt-get exited with 100:\nE: Unable to locate package libnss3");
  assert.deepEqual(state.log.slice(0, 1), ["downloading"]);
  assert.equal(made.usable(), false);
  assert.equal(existsSync(path.join(folder, "installed.json")), false);
});

test("one install at a time: asking again while one is under way waits for it", async () => {
  const folder = path.join(scratch(), "agent");
  let runs = 0;
  let finish!: () => void;
  const { made } = installer(folder, async () => {
    runs++;
    mkdirSync(folder, { recursive: true });
    await new Promise<void>((resolve) => (finish = resolve));
    return {};
  });
  const first = made.install();
  const second = made.install();
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  finish();
  await first;
  assert.equal(runs, 1);
});

test("a removal stops an install under way, takes the folder and what goes with it, and leaves it missing", async () => {
  const folder = path.join(scratch(), "agent");
  const { made, removed } = installer(folder, async ({ signal }) => {
    mkdirSync(folder, { recursive: true });
    await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("Stopped"))));
    return {};
  });
  const installing = made.install();
  await new Promise((resolve) => setImmediate(resolve));
  await made.remove();
  await installing;
  assert.equal(made.state().phase, "missing");
  assert.equal(made.state().error, undefined);
  assert.equal(existsSync(folder), false);
  assert.equal(removed(), 1);
});

test("installed.json that is not one is no install", () => {
  const folder = scratch();
  writeFileSync(path.join(folder, "installed.json"), '{"from": 3}');
  assert.equal(readInstalled(folder), undefined);
  writeFileSync(path.join(folder, "installed.json"), "not json");
  assert.equal(readInstalled(folder), undefined);
  assert.equal(readFileSync(path.join(folder, "installed.json"), "utf8"), "not json");
});
