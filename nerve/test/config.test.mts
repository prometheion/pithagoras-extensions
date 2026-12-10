/** What the settings say of themselves: where the store stands (this extension's own data folder), what a save keeps,
 * what the setup writes, and what the settings page is shown -- each against throwaway directories, never the person's. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, save, saveSetup, setStopOff, view, defaults } from "../src/config.ts";

function withHome(fn: () => void): void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "nerve-settings-"));
  process.env.PITHAGORAS_NERVE_DATA_DIR = path.join(home, "data");
  try {
    fn();
  } finally {
    delete process.env.PITHAGORAS_NERVE_DATA_DIR;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test("nothing saved means the defaults stand", () => {
  withHome(() => {
    const s = load();
    assert.equal(s.name, defaults().name);
    assert.ok(s.arch === "x86_64" || s.arch === "aarch64");
    assert.equal(s.ownerToken, undefined);
  });
});

test("a save keeps what it is given and only that: the name, the addresses, the architecture", () => {
  withHome(() => {
    save({ name: "zu hause", arch: "aarch64", publicUrl: "https://nerve.example.org:7443" });
    const s = load();
    assert.equal(s.name, "zu hause");
    assert.equal(s.arch, "aarch64");
    assert.equal(s.publicUrl, "https://nerve.example.org:7443");
    // An empty address is a removal, not a save of nothing.
    save({ publicUrl: "" });
    assert.equal(load().publicUrl, undefined);
  });
});

test("the settings page is shown everything but the tokens: whether they are set, and nothing of them", () => {
  withHome(() => {
    saveSetup({ ownerToken: "nrv_owner_secret", harnessToken: "nrv_harness_secret", mcpUrl: "http://127.0.0.1:7481/mcp", uiUrl: "https://127.0.0.1:7480" });
    const shown = view(load());
    assert.equal(shown.ownerTokenSet, true);
    assert.equal(shown.harnessTokenSet, true);
    assert.ok(!JSON.stringify(shown).includes("nrv_owner_secret"));
    assert.ok(!JSON.stringify(shown).includes("nrv_harness_secret"));
    assert.equal(shown.mcpUrl, "http://127.0.0.1:7481/mcp");
  });
});

test("the asking-before-executing switch is opt-in: off unless set, and kept as set", () => {
  withHome(() => {
    assert.equal(load().approveExecute, undefined);
    assert.equal(view(load()).approveExecute, false);
    save({ approveExecute: true });
    assert.equal(load().approveExecute, true);
    assert.equal(view(load()).approveExecute, true);
    save({ approveExecute: false });
    assert.equal(load().approveExecute, false);
  });
});

test("the version is a pin or nothing: unset takes the newest pre-release, a tag stands as saved", () => {
  withHome(() => {
    assert.equal(load().version, undefined);
    assert.equal(view(load()).version, "");
    save({ version: "pre3-v0.1.0" });
    assert.equal(load().version, "pre3-v0.1.0");
    save({ version: "" });
    assert.equal(load().version, undefined);
  });
});

test("a file that is not one this module wrote yields the defaults, silently", () => {
  withHome(() => {
    fs.mkdirSync(process.env.PITHAGORAS_NERVE_DATA_DIR!, { recursive: true });
    fs.writeFileSync(path.join(process.env.PITHAGORAS_NERVE_DATA_DIR!, "settings.json"), "not json at all");
    assert.equal(load().name, defaults().name);
  });
});

test("the stop stands as the stop button leaves it, and the last tag as the setup leaves it", () => {
  withHome(() => {
    assert.equal(load().stopped, undefined);
    save({ stopped: true });
    assert.equal(load().stopped, true);
    save({ stopped: false });
    assert.equal(load().stopped, false);
    saveSetup({ resolvedTag: "pre3-v0.1.0" });
    assert.equal(load().resolvedTag, "pre3-v0.1.0");
    // A page's save takes no resolved tag: that is the setup's alone, as the tokens are.
    save({ resolvedTag: "somewhere-else" });
    assert.equal(load().resolvedTag, "pre3-v0.1.0");
  });
});

test("the settings file is for this machine's user alone: the folder 0700, the file 0600", () => {
  withHome(() => {
    save({ name: "heimlich" });
    const dir = process.env.PITHAGORAS_NERVE_DATA_DIR!;
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, "settings.json")).mode & 0o777, 0o600);
    // The setup's write narrows the same way, and a file that stands is narrowed rather than left at its mode.
    saveSetup({ ownerToken: "nrv_owner_test" });
    assert.equal(fs.statSync(path.join(dir, "settings.json")).mode & 0o777, 0o600);
  });
});

test("the stop's record of the MCP entry it switched off is the stop's alone", () => {
  withHome(() => {
    assert.equal(load().stopOff, undefined);
    setStopOff(true);
    assert.equal(load().stopOff, true);
    // A page's save keeps it, but never takes it: the record is the stop's and the setup's alone.
    save({ name: "x" });
    assert.equal(load().stopOff, true);
    save({ stopOff: false } as never);
    assert.equal(load().stopOff, true);
    setStopOff(false);
    assert.equal(load().stopOff, undefined);
  });
});
