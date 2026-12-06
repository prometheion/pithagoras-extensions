import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { chromiumPackages, fontsConf, multiarch, osRelease, platformKey } from "../src/server/libs.ts";
import { BUNDLE, OS_RELEASE } from "./fakes.mts";

test("the system is read from os-release, quoted or not, and named as Playwright's table names it", () => {
  const os = osRelease(OS_RELEASE);
  assert.deepEqual(os, { id: "debian", versionId: "12", pretty: "Debian GNU/Linux 12 (bookworm)" });
  assert.equal(platformKey(os), "debian12-x64");
  assert.equal(platformKey(osRelease("ID=ubuntu\nVERSION_ID='24.04'\n")), "ubuntu24.04-x64");
  assert.equal(osRelease("ID=alpine\nVERSION_ID=3.20\n").pretty, "alpine 3.20");
});

test("Chromium's packages are the list under the system's key, and a system the table lacks is said", () => {
  assert.deepEqual(chromiumPackages(BUNDLE, "debian12-x64"), ["libasound2", "libnss3", "libgbm1"]);
  assert.deepEqual(chromiumPackages(BUNDLE, "ubuntu24.04-x64"), ["libasound2t64"]);
  assert.throws(() => chromiumPackages(BUNDLE, "alpine3.20-x64"), /Playwright has no list of Chromium's libraries for alpine3\.20-x64/);
});

test("the table is read from the playwright-core this repository installs, as it is laid out there", () => {
  const core = path.dirname(createRequire(import.meta.url).resolve("playwright-core/package.json"));
  const bundle = readFileSync(path.join(core, "lib", "coreBundle.js"), "utf8");
  const packages = chromiumPackages(bundle, "debian12-x64");
  assert.ok(packages.includes("libnss3") && packages.includes("libgbm1"), packages.join(" "));
});

test("the libraries' folder follows the processor, and one with no Debian name is refused", () => {
  assert.equal(multiarch("x64"), "x86_64-linux-gnu");
  assert.equal(multiarch("arm64"), "aarch64-linux-gnu");
  assert.throws(() => multiarch("ia32"), /x64 and arm64 Linux, not ia32/);
});

test("fontconfig is told the unpacked fonts and the system's, and caches in the HOME of whoever runs the shell", () => {
  const conf = fontsConf("/data/agent-files/%40pithagoras%2Fskap/system/root");
  assert.match(conf, /<dir>\/data\/agent-files\/%40pithagoras%2Fskap\/system\/root\/usr\/share\/fonts<\/dir>/);
  assert.match(conf, /<dir>\/usr\/share\/fonts<\/dir>/);
  assert.match(conf, /<cachedir prefix="xdg">fontconfig<\/cachedir>/);
  assert.match(fontsConf("/a&b"), /<dir>\/a&amp;b\/usr\/share\/fonts<\/dir>/);
});
