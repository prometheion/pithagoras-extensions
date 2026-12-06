import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { commandOwner } from "../../shared/agent-files.ts";
import { SkapRuntime } from "../src/server/runtime.ts";
import { IN_THE_PORTAL } from "../src/server/skill.ts";
import { dataLayout, fakeCommands, OS_RELEASE, scratch } from "./fakes.mts";

/** skap's runtime, installed with commands that do what the real ones leave behind (fakes.mts), on a laid-out data folder. */

function runtime(options: { fail?: string; wanted?: string } = {}) {
  const { data, dataDir, bin } = dataLayout();
  const osReleaseFile = path.join(scratch(), "os-release");
  writeFileSync(osReleaseFile, OS_RELEASE);
  const commands = fakeCommands({ fail: options.fail });
  const logs: string[] = [];
  const made = new SkapRuntime({ dataDir, wanted: options.wanted ?? "skap@0.1.0", log: (text) => logs.push(text), exec: commands.exec, node: "/usr/local/bin/node", osReleaseFile, arch: "x64", env: { PATH: "/usr/bin", HOME: "/data/home" } });
  return { made, commands, logs, data, dataDir, bin, folder: path.join(data, "agent-files", "%40pithagoras%2Fskap") };
}

test("the runtime goes in the agents' folder beside the package's own, with skap in BIN_DIR", () => {
  const { made, folder, bin } = runtime();
  assert.equal(made.folder, folder);
  assert.equal(made.command, path.join(bin, "skap"));
  assert.equal(made.skills, path.join(folder, "skills"));
  assert.deepEqual(made.env(), {
    PLAYWRIGHT_BROWSERS_PATH: path.join(folder, "browsers"),
    LD_LIBRARY_PATH: `${path.join(folder, "system/root/usr/lib/x86_64-linux-gnu")}:${path.join(folder, "system/root/lib/x86_64-linux-gnu")}`,
    FONTCONFIG_FILE: path.join(folder, "system/fonts.conf"),
  });
  assert.equal(made.state().phase, "missing");
});

test("an install runs npm, Playwright, apt and dpkg-deb in turn, checks that skap renders, and puts skap on PATH", async () => {
  const { made, commands, folder, bin, dataDir } = runtime();
  await made.install();
  assert.deepEqual(commands.names(), ["npm install", `node ${path.join(folder, "tools/node_modules/playwright-core/cli.js")}`, "apt-get update", "apt-get install", "dpkg-deb -x", "dpkg-deb -x", "chmod -R", "skap init", "skap check"]);
  const [npm, browser, update, download] = commands.ran;
  assert.deepEqual(npm.argv.slice(1, 8), ["install", "--prefix", path.join(folder, "tools"), "--omit=dev", "--ignore-scripts", "--no-package-lock", "--cache"]);
  assert.equal(npm.argv.at(-1), "skap@0.1.0");
  assert.ok(npm.argv[8].startsWith(dataDir), "npm's cache is the extension's own");
  assert.deepEqual(browser.argv.slice(1), [path.join(folder, "tools/node_modules/playwright-core/cli.js"), "install", "--only-shell", "chromium"]);
  assert.equal(browser.env?.PLAYWRIGHT_BROWSERS_PATH, path.join(folder, "browsers"));
  for (const apt of [update, download]) {
    assert.ok(apt.argv.includes("Dir::State::status=/var/lib/dpkg/status"), "against the system's record of what is installed");
    assert.ok(apt.argv.some((a) => a.startsWith(`Dir::State::Lists=${dataDir}`)) && apt.argv.some((a) => a.startsWith(`Dir::Cache=${dataDir}`)), "with lists and a cache of its own");
  }
  assert.deepEqual(download.argv.slice(1, 5), ["install", "--download-only", "--yes", "--no-install-recommends"]);
  for (const pkg of ["libasound2", "libnss3", "libgbm1", "libfontconfig1", "fonts-liberation", "fonts-noto-color-emoji"]) assert.ok(download.argv.includes(pkg), pkg);
  assert.ok(!download.argv.includes("libgtk-3-0"), "Firefox's list is not Chromium's");

  const check = commands.ran.slice(-2);
  assert.equal(check[0].argv[0], path.join(folder, "bin/skap"));
  assert.equal(check[1].env?.SKAP_NO_WARM, "1");
  assert.ok(check[1].env?.HOME?.startsWith(dataDir), "the check runs with a HOME of the extension's own");

  const state = made.state();
  assert.equal(state.phase, "ready");
  assert.deepEqual(state.installed?.versions, { skap: "0.1.0", playwright: "1.65.2", chromium: "1255", system: "Debian GNU/Linux 12 (bookworm)", packages: "2" });
  assert.equal(commandOwner(path.join(bin, "skap")), "@pithagoras/skap");
  assert.match(readFileSync(path.join(bin, "skap"), "utf8"), new RegExp(`exec '${path.join(folder, "bin/skap")}' "\\$@"`));
  assert.equal(existsSync(path.join(dataDir, "staging")), false, "the staging folder goes when it is done");
});

test("the launcher runs the installed skap with the portal's node and the shell's environment", async () => {
  const { made, folder } = runtime();
  await made.install();
  const launcher = readFileSync(path.join(folder, "bin/skap"), "utf8");
  assert.equal(statSync(path.join(folder, "bin/skap")).mode & 0o777, 0o755);
  assert.match(launcher, new RegExp(`export PLAYWRIGHT_BROWSERS_PATH='${path.join(folder, "browsers")}'`));
  assert.match(launcher, /export LD_LIBRARY_PATH='[^']+x86_64-linux-gnu'"\$\{LD_LIBRARY_PATH:\+:\$LD_LIBRARY_PATH\}"/);
  assert.match(launcher, new RegExp(`export FONTCONFIG_FILE='${path.join(folder, "system/fonts.conf")}'`));
  assert.match(launcher, new RegExp(`exec '/usr/local/bin/node' '${path.join(folder, "tools/node_modules/skap/bin/skap.js")}' "\\$@"`));
  assert.match(readFileSync(path.join(folder, "system/fonts.conf"), "utf8"), /system\/root\/usr\/share\/fonts/);
});

test("the skill is skap's own guide under a skill's frontmatter, with what is different in the portal", async () => {
  const { made, folder } = runtime();
  await made.install();
  const skill = readFileSync(path.join(folder, "skills/skap/SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: skap\ndescription: "Make 3D game assets as plain three\.js files/);
  assert.match(skill, /<!-- made by @pithagoras\/skap from skap 0\.1\.0's templates\/AGENTS\.md -->/);
  assert.ok(skill.includes("## 3D assets (skap)\n\nAssets are `<name>.asset.js` files.\n"), "skap's guide, as it is");
  assert.ok(skill.endsWith(IN_THE_PORTAL));
  assert.match(IN_THE_PORTAL, /skap view <asset or folder> > \.skap\/view\.log 2>&1 & echo \$!/);
});

test("a failed step fails the install with its lines, and puts no command on PATH", async () => {
  const { made, bin, commands } = runtime({ fail: "apt-get install" });
  await assert.rejects(made.install(), /apt-get exited with 1/);
  const state = made.state();
  assert.equal(state.phase, "failed");
  assert.match(state.error!, /apt-get install: something went wrong/);
  assert.ok(state.log.includes("apt-get install: something went wrong"));
  assert.ok(!commands.names().includes("dpkg-deb -x"));
  assert.equal(existsSync(path.join(bin, "skap")), false);
});

test("a check that fails fails the install: a runtime that cannot render is not offered", async () => {
  const { made } = runtime({ fail: "skap check" });
  await assert.rejects(made.install(), /skap exited with 1/);
  assert.equal(made.usable(), false);
});

test("a removal takes the folder and skap off PATH, and says so to those that hear the runtime", async () => {
  const { made, folder, bin } = runtime();
  await made.install();
  let heard = 0;
  const off = made.on(() => heard++);
  await made.remove();
  off();
  assert.equal(existsSync(folder), false);
  assert.equal(existsSync(path.join(bin, "skap")), false);
  assert.equal(made.state().phase, "missing");
  assert.ok(heard >= 2, "removing, then missing");
});

test("an install from another spec than the one wanted now reads as outdated after the extension's update", async () => {
  const first = runtime({ wanted: "skap@0.0.9" });
  await first.made.install();
  const next = new SkapRuntime({ dataDir: first.dataDir, wanted: "skap@0.1.0", log: () => {}, exec: first.commands.exec, arch: "x64" });
  assert.equal(next.state().phase, "outdated");
  assert.equal(next.usable(), true);
});
