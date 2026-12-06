import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { commandOwner } from "../../shared/agent-files.ts";
import { DraumTools } from "../src/server/tools.ts";
import { IN_THE_PORTAL } from "../src/server/skill.ts";
import { dataLayout, fakeCommands, fakeSkap } from "./fakes.mts";

/** draum, installed with commands that do what the real ones leave behind (fakes.mts), on skap's runtime as skap's half gives it. */

function tools(options: { fail?: string; wanted?: string; skapInstalled?: boolean; skapFails?: boolean } = {}) {
  const { data, dataDir, bin } = dataLayout();
  const commands = fakeCommands({ fail: options.fail });
  const skap = fakeSkap({ installed: options.skapInstalled, fail: options.skapFails });
  const made = new DraumTools({ dataDir, wanted: options.wanted ?? "draum@0.1.0", skap: skap.api, log: () => {}, exec: commands.exec, node: "/usr/local/bin/node", env: { PATH: "/usr/bin", HOME: "/data/home" } });
  return { made, commands, skap, data, dataDir, bin, folder: path.join(data, "agent-files", "%40pithagoras%2Fdraum") };
}

test("draum goes in the agents' folder beside the package's own, with draum in BIN_DIR", () => {
  const { made, folder, bin } = tools();
  assert.equal(made.folder, folder);
  assert.equal(made.command, path.join(bin, "draum"));
  assert.equal(made.skills, path.join(folder, "skills"));
  assert.equal(made.state().phase, "missing");
  assert.equal(made.usable(), false);
});

test("an install runs npm, gets the shell its Playwright asks for from skap, writes the skill, checks a game, and puts draum on PATH", async () => {
  const { made, commands, skap, folder, bin, dataDir } = tools();
  await made.install();
  assert.deepEqual(commands.names(), ["npm install", "draum skill", "chmod -R", "draum init", "draum check"]);
  const npm = commands.ran[0];
  assert.deepEqual(npm.argv.slice(1, 8), ["install", "--prefix", path.join(folder, "tools"), "--omit=dev", "--ignore-scripts", "--no-package-lock", "--cache"]);
  assert.ok(npm.argv[8].startsWith(dataDir), "npm's cache is the extension's own");
  assert.equal(npm.argv.at(-1), "draum@0.1.0");
  assert.deepEqual(skap.asked, [`browserFor ${path.join(folder, "tools/node_modules/playwright-core")}`], "skap's runtime was there, so only the shell was asked for");

  const [, skill, , init, check] = commands.ran;
  assert.deepEqual(skill.argv, [path.join(folder, "bin/draum"), "skill", "--install", "--dir", path.join(folder, "skills/draum")]);
  assert.equal(init.argv[0], path.join(folder, "bin/draum"));
  assert.equal(check.argv[2], init.argv[2], "the game it made is the one it checks");
  assert.equal(check.env?.DRAUM_NO_WARM, "1");
  assert.ok(check.env?.HOME?.startsWith(dataDir), "the check runs with a HOME of the extension's own");

  const state = made.state();
  assert.equal(state.phase, "ready");
  assert.deepEqual(state.installed?.versions, { draum: "0.1.0", skap: "0.1.0", playwright: "1.65.2" });
  assert.equal(made.usable(), true);
  assert.equal(commandOwner(path.join(bin, "draum")), "@pithagoras/draum");
  assert.equal(existsSync(path.join(dataDir, "staging")), false, "the staging folder goes when it is done");
});

test("the launcher runs the installed draum with the portal's node and skap's runtime in its environment", async () => {
  const { made, folder } = tools();
  await made.install();
  const launcher = readFileSync(path.join(folder, "bin/draum"), "utf8");
  assert.equal(statSync(path.join(folder, "bin/draum")).mode & 0o777, 0o755);
  assert.match(launcher, /export PLAYWRIGHT_BROWSERS_PATH='\/skap\/browsers'/);
  assert.match(launcher, /export LD_LIBRARY_PATH='\/skap\/system\/root\/usr\/lib\/x86_64-linux-gnu'"\$\{LD_LIBRARY_PATH:\+:\$LD_LIBRARY_PATH\}"/);
  assert.match(launcher, /export FONTCONFIG_FILE='\/skap\/system\/fonts\.conf'/);
  assert.match(launcher, new RegExp(`exec '/usr/local/bin/node' '${path.join(folder, "tools/node_modules/draum/bin/draum.js")}' "\\$@"`));
});

test("the skill is the one draum writes, its references with it, and what is different in the portal after it", async () => {
  const { made, folder } = tools();
  await made.install();
  const skill = readFileSync(path.join(folder, "skills/draum/SKILL.md"), "utf8");
  assert.ok(skill.startsWith("---\nname: draum\n"), "draum's own frontmatter");
  assert.ok(skill.includes("# draum\n\nGames are folders.\n\n## draum in this portal"));
  assert.ok(skill.endsWith(IN_THE_PORTAL));
  assert.ok(existsSync(path.join(folder, "skills/draum/references/nodes.md")));
  assert.match(IN_THE_PORTAL, /draum dev <game folder> > \.draum\/dev\.log 2>&1 & echo \$!/);
  assert.match(IN_THE_PORTAL, /http:\/\/127\.0\.0\.1:3090\//);
});

test("without skap's runtime, an install installs it first; one that fails fails draum's, before npm runs", async () => {
  const first = tools({ skapInstalled: false });
  assert.equal(first.made.usable(), false);
  await first.made.install();
  assert.equal(first.skap.asked[0], "install");
  assert.equal(first.made.state().phase, "ready");

  const failing = tools({ skapInstalled: false, skapFails: true });
  await assert.rejects(failing.made.install(), /skap's runtime: apt-get exited with 100/);
  assert.equal(failing.made.state().phase, "failed");
  assert.deepEqual(failing.commands.names(), []);
});

test("installed but with skap's runtime gone, draum is not usable, and those that hear it are told", async () => {
  const { made, skap } = tools();
  await made.install();
  let heard = 0;
  made.on(() => heard++);
  skap.set("missing");
  made.told();
  assert.equal(made.state().phase, "ready");
  assert.equal(made.usable(), false);
  assert.equal(heard, 1);
});

test("a failed step fails the install with its lines, and puts no command on PATH", async () => {
  const { made, bin } = tools({ fail: "draum check" });
  await assert.rejects(made.install(), /draum exited with 1/);
  const state = made.state();
  assert.equal(state.phase, "failed");
  assert.match(state.error!, /draum check: something went wrong/);
  assert.equal(existsSync(path.join(bin, "draum")), false);
});

test("a removal takes the folder and draum off PATH, and leaves skap's runtime", async () => {
  const { made, folder, bin, skap } = tools();
  await made.install();
  await made.remove();
  assert.equal(existsSync(folder), false);
  assert.equal(existsSync(path.join(bin, "draum")), false);
  assert.equal(made.state().phase, "missing");
  assert.equal(skap.api.usable(), true);
});
