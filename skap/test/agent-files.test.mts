import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { agentFolder, binDir, commandOwner, openFolder, putCommand, removeCommand, run, writeLauncher } from "../../shared/agent-files.ts";
import { scratch } from "./fakes.mts";

/** The shared helpers for what an extension installs for the agents (shared/agent-files.ts), which skap and draum both use. */

test("the agents' folder is beside the package's own, named as the portal names that one; BIN_DIR is the portal's", () => {
  assert.equal(agentFolder("/data/extension-data/%40pithagoras%2Fskap"), "/data/agent-files/%40pithagoras%2Fskap");
  assert.equal(binDir("/data/extension-data/%40pithagoras%2Fskap", {}), "/data/bin");
  assert.equal(binDir("/data/extension-data/%40pithagoras%2Fskap", { BIN_DIR: "/opt/bin" }), "/opt/bin");
});

test("a folder is opened to everyone up to the top named, and no further", () => {
  const top = path.join(scratch(), "agent-files");
  mkdirSync(top, { mode: 0o700 });
  const inner = path.join(top, "pkg", "bin");
  openFolder(inner, top);
  for (const dir of [top, path.dirname(inner), inner]) assert.equal(statSync(dir).mode & 0o777, 0o755, dir);
  assert.notEqual(statSync(path.dirname(top)).mode & 0o777, 0o755);
});

test("a command is put on PATH with its package's mark, runs its target, and says what to do while that is not there", () => {
  const dir = scratch();
  const bin = path.join(dir, "bin");
  const target = path.join(dir, "tool", "bin", "skap");
  const file = putCommand({ bin, name: "skap", target, pkg: "@pithagoras/skap", notReady: "skap is not ready: install it in Settings." });
  assert.equal(commandOwner(file), "@pithagoras/skap");
  assert.equal(statSync(file).mode & 0o777, 0o755);
  const missing = (() => {
    try {
      execFileSync(file, ["x"], { stdio: "pipe" });
      return null;
    } catch (e) {
      return e as { status: number; stderr: Buffer };
    }
  })();
  assert.equal(missing?.status, 127);
  assert.match(String(missing?.stderr), /skap is not ready: install it in Settings\./);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, '#!/bin/sh\necho "ran with $*"\n', { mode: 0o755 });
  assert.equal(execFileSync(file, ["render", "a b.asset.js"], { encoding: "utf8" }).trim(), "ran with render a b.asset.js");
});

test("a command is not put over one that is not the package's, and only the package's is removed", () => {
  const bin = path.join(scratch(), "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "skap"), "#!/bin/sh\necho mine\n", { mode: 0o755 });
  assert.throws(() => putCommand({ bin, name: "skap", target: "/x", pkg: "@pithagoras/skap", notReady: "-" }), /is there already and is not this extension's/);
  removeCommand({ bin, name: "skap", pkg: "@pithagoras/skap" });
  assert.equal(readFileSync(path.join(bin, "skap"), "utf8"), "#!/bin/sh\necho mine\n");
  putCommand({ bin, name: "draum", target: "/x", pkg: "@pithagoras/draum", notReady: "-" });
  assert.throws(() => putCommand({ bin, name: "draum", target: "/y", pkg: "@pithagoras/skap", notReady: "-" }), /is a command of @pithagoras\/draum/);
  removeCommand({ bin, name: "draum", pkg: "@pithagoras/skap" });
  assert.equal(commandOwner(path.join(bin, "draum")), "@pithagoras/draum");
  removeCommand({ bin, name: "draum", pkg: "@pithagoras/draum" });
  assert.equal(commandOwner(path.join(bin, "draum")), undefined);
});

test("a launcher sets its environment, keeps the caller's library path after its own, and passes its arguments on", () => {
  const file = path.join(scratch(), "bin", "tool");
  writeLauncher(file, { PLAYWRIGHT_BROWSERS_PATH: "/a b/browsers", LD_LIBRARY_PATH: "/libs/one:/libs/two", FONTCONFIG_FILE: "/it's/fonts.conf" }, ["/bin/sh", "-c", 'echo "$PLAYWRIGHT_BROWSERS_PATH|$LD_LIBRARY_PATH|$FONTCONFIG_FILE|$0|$1"', "zero"]);
  const env = { PATH: process.env.PATH, LD_LIBRARY_PATH: "/theirs" };
  assert.equal(execFileSync(file, ["one"], { encoding: "utf8", env }).trim(), "/a b/browsers|/libs/one:/libs/two:/theirs|/it's/fonts.conf|zero|one");
  assert.equal(execFileSync(file, ["one"], { encoding: "utf8", env: { PATH: process.env.PATH } }).trim(), "/a b/browsers|/libs/one:/libs/two|/it's/fonts.conf|zero|one");
});

test("run gives each line it prints, writes what everyone reads, and fails with its last lines", async () => {
  const dir = scratch();
  const lines: string[] = [];
  await run(["sh", "-c", `echo one; echo two >&2; printf three; touch "${dir}/made"`], { line: (text) => lines.push(text) });
  assert.deepEqual(lines.sort(), ["one", "three", "two"]);
  assert.equal(statSync(path.join(dir, "made")).mode & 0o777, 0o644);
  await assert.rejects(run(["sh", "-c", "echo why; exit 3"]), /sh exited with 3:\nwhy/);
});

test("run ends what it started when it is aborted", async () => {
  const abort = new AbortController();
  const started = Date.now();
  const running = run(["sh", "-c", "sleep 30"], { signal: abort.signal });
  setTimeout(() => abort.abort(), 100);
  await assert.rejects(running, /Stopped/);
  assert.ok(Date.now() - started < 5000);
});
