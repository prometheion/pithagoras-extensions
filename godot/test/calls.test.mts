import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { mcpClient } from "../../shared/mcp.ts";
import { relay } from "../../shared/relay.ts";
import { ACTS, LABELS } from "../src/labels.ts";
import { godotCalls, MAX_FILE } from "../src/server/calls.ts";
import { fakeMcp, fakePortal, LISTED } from "./fakes.mts";

/**
 * The files Godot's tools carry between the chat's folder and the open project: import_file reads a file of the chat's
 * folder as the chat's agent and sends its bytes to the server beside the call; export_file fetches a file of the
 * project and writes it into the chat's folder as the agent may write there. Neither passes through the model.
 */

const server = await fakeMcp("tok");
after(() => server.close());

/** A PNG's first bytes and some binary after them: not text, so nothing could have read it as text on the way. */
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from([0, 255, 0, 10, 13, 0])]);

function setup(address = async () => ({ host: "127.0.0.1", port: server.port })) {
  const fake = fakePortal();
  const mcp = mcpClient({ url: async () => `http://127.0.0.1:${(await address()).port}/mcp`, token: () => "tok" });
  const tools = relay({ portal: fake.portal, prefix: "godot", app: "Godot", mcp, bundled: LISTED, labels: LABELS, acts: ACTS, installedFile: path.join(fake.dataDir, "installed"), calls: godotCalls(fake.portal, { address, token: () => "tok" }) });
  tools.setInstalled(true);
  const tool = (name: string) => fake.registered().find((t) => t.name === `godot_${name}`);
  const call = (name: string, params: Record<string, unknown>) => tool(name).execute("c", params, undefined);
  const sent = (name: string) => server.seen.filter((s) => s.method === "tools/call" && s.params.name === name).map((s) => s.params.arguments);
  server.answers.set("import_file", { content: [{ type: "text", text: "res://art/hero.png: CompressedTexture2D, 22 bytes" }], isError: false });
  return { fake, tool, call, sent };
}

/** What each MCP call of a tool was sent, from here on: the server is shared by the tests. */
function calls(name: string) {
  const before = server.seen.length;
  return () => server.seen.slice(before).filter((s) => s.method === "tools/call" && s.params.name === name).map((s) => s.params.arguments);
}

test("the guard sees an import as the model made it, with path as the file it reads, and holds it as an upload", () => {
  const { tool } = setup();
  const imports = tool("import_file");
  assert.equal(imports.prepareArguments, undefined, "nothing is read before the guard looks: it is shown the path");
  assert.deepEqual(imports.guard, { outside: true, acts: ["upload"] });
  assert.deepEqual(Object.keys(imports.parameters.properties), ["path", "to"]);
  assert.deepEqual(imports.parameters.required, ["path"]);
  const exports = tool("export_file");
  assert.equal(exports.prepareArguments, undefined);
  assert.deepEqual(exports.guard, { outside: true, acts: ["persist"] });
  assert.deepEqual(Object.keys(exports.parameters.properties), ["from", "path"]);
});

test("an import reads the file as the chat's agent, sends its bytes as they are, and the call names them by the server's id", async () => {
  const { fake, call } = setup();
  const sent = calls("import_file");
  mkdirSync(path.join(fake.chatDir, "art"));
  writeFileSync(path.join(fake.chatDir, "art/hero.png"), PNG);
  const result = await call("import_file", { path: "art/hero.png", to: "res://art/" });
  assert.deepEqual(result, { content: [{ type: "text", text: "res://art/hero.png: CompressedTexture2D, 22 bytes" }], details: {} });
  assert.deepEqual(fake.opened, [{ rel: path.join("art", "hero.png"), options: { likeParent: true, chats: ["chat-1"] } }], "opened as the chat's agent");
  const [args] = sent();
  assert.deepEqual(Object.keys(args).sort(), ["name", "staged", "to"], "the server is not given the path in the chat's folder");
  assert.equal(args.to, "res://art/");
  assert.equal(args.name, "hero.png");
  const got = server.staged.get(args.staged)!;
  assert.deepEqual(got.bytes, PNG, "the bytes as they are");
  assert.equal(got.headers["content-type"], "application/octet-stream");
  assert.equal(got.headers["content-length"], String(PNG.length));
  assert.equal(got.headers.authorization, "Bearer tok");
  // Absolute inside the chat's folder is the same file; without to, the server is sent none.
  await call("import_file", { path: path.join(fake.chatDir, "art/hero.png") });
  const [, second] = sent();
  assert.deepEqual(Object.keys(second).sort(), ["name", "staged"]);
  assert.deepEqual(server.staged.get(second.staged)!.bytes, PNG);
});

test("an import finds the file by a path through the link the chat's workspace is named by", async () => {
  const { fake, call } = setup();
  const sent = calls("import_file");
  writeFileSync(path.join(fake.chatDir, "beep.ogg"), PNG);
  const link = path.join(realpathSync(mkdtempSync(path.join(os.tmpdir(), "flair-godot-link-"))), "workspace");
  symlinkSync(fake.chatDir, link);
  fake.chat.workspace = link;
  await call("import_file", { path: path.join(link, "beep.ogg"), to: "res://sfx/" });
  assert.deepEqual(fake.opened.map((o) => o.rel), ["beep.ogg"]);
  assert.equal(sent()[0].name, "beep.ogg");
});

test("an empty file is sent empty", async () => {
  const { fake, call } = setup();
  const sent = calls("import_file");
  writeFileSync(path.join(fake.chatDir, ".gdignore"), "");
  await call("import_file", { path: ".gdignore", to: "res://exports/" });
  const got = server.staged.get(sent()[0].staged)!;
  assert.equal(got.bytes.length, 0);
  assert.equal(got.headers["content-length"], "0");
});

test("a file outside the chat's folder, one that is not there, a folder, one the agent may not read and one too big are refused before Godot is asked", async () => {
  const { fake, call } = setup();
  const sent = calls("import_file");
  const stagedBefore = server.staged.size;
  const run = (params: Record<string, unknown>) => call("import_file", params);
  await assert.rejects(run({ path: "../other-agent/secret.png" }), /^Error: \.\.\/other-agent\/secret\.png is not in this chat's folder: only a file there can be imported\. Save it there first\.$/);
  await assert.rejects(run({ path: "/etc/passwd" }), /\/etc\/passwd is not in this chat's folder/);
  await assert.rejects(run({ path: "." }), /\. is not in this chat's folder/, "the folder itself is not a file");
  assert.deepEqual(fake.opened, [], "nothing outside it is opened");
  await assert.rejects(run({ path: "nope.png" }), /^Error: There is no file nope\.png in this chat's folder\.$/);
  mkdirSync(path.join(fake.chatDir, "pack"));
  await assert.rejects(run({ path: "pack" }), /^Error: pack is not a file this chat's agent may read\.$/);
  writeFileSync(path.join(fake.chatDir, "closed.png"), PNG);
  fake.files.refuse = "invalid";
  await assert.rejects(run({ path: "closed.png" }), /^Error: closed\.png is not a file this chat's agent may read\.$/);
  fake.files.refuse = "failed";
  await assert.rejects(run({ path: "closed.png" }), /^Error: closed\.png could not be read: refused: closed\.png$/);
  fake.files.refuse = undefined;
  // One byte over the limit, and nothing on the disk: a sparse file.
  writeFileSync(path.join(fake.chatDir, "huge.glb"), "");
  truncateSync(path.join(fake.chatDir, "huge.glb"), MAX_FILE + 1);
  await assert.rejects(run({ path: "huge.glb" }), /^Error: huge\.glb is 268435457 bytes, over the 268435456 bytes \(256 MB\) import_file takes\.$/);
  assert.deepEqual(sent(), [], "Godot was asked nothing");
  assert.equal(server.staged.size, stagedBefore, "and sent nothing");
});

test("a server that cannot be reached is Godot not running, at the import's upload as at any call", async () => {
  const { fake, call } = setup(async () => ({ host: "127.0.0.1", port: 1 }));
  writeFileSync(path.join(fake.chatDir, "hero.png"), PNG);
  await assert.rejects(call("import_file", { path: "hero.png" }), /^Error: Godot is not running\. The person can start it in Settings → Godot\.$/);
  const gone = setup(async () => {
    throw new Error("There is no container pithagoras-godot");
  });
  writeFileSync(path.join(gone.fake.chatDir, "hero.png"), PNG);
  await assert.rejects(gone.call("import_file", { path: "hero.png" }), /^Error: Godot is not running\./);
});

test("an import the server refuses is a failed call with what it said", async () => {
  const { fake, call } = setup();
  writeFileSync(path.join(fake.chatDir, "project.godot"), "x");
  server.answers.set("import_file", { content: [{ type: "text", text: "project.godot is managed by the editor; change project settings with execute_gdscript" }], isError: true });
  await assert.rejects(call("import_file", { path: "project.godot" }), /^Error: project\.godot is managed by the editor/);
});

/** export_file as the server answers it: which file, and how large. */
function exporting(file: string, bytes: Buffer) {
  server.project.set(file, bytes);
  server.answers.set("export_file", { content: [{ type: "text", text: JSON.stringify({ path: file, bytes: bytes.length }, null, 1) }], isError: false });
}

test("an export is fetched from the server and saved in the chat's folder, which shows it under the call", async () => {
  const { fake, call } = setup();
  const sent = calls("export_file");
  exporting("res://art/hero.png", PNG);
  const result = await call("export_file", { from: "res://art/hero.png" });
  assert.deepEqual(sent(), [{ from: "res://art/hero.png" }], "the server is told only which file");
  assert.deepEqual(result, { content: [{ type: "text", text: "Saved res://art/hero.png in your own files as hero.png (22 bytes)." }], details: { files: [{ path: "hero.png" }] } });
  assert.deepEqual(readFileSync(path.join(fake.chatDir, "hero.png")), PNG);
  // A second one is a file of its own beside it: nothing is written over.
  const again = await call("export_file", { from: "res://art/hero.png" });
  assert.deepEqual(again.details, { files: [{ path: "hero (2).png" }] });
  assert.deepEqual(readFileSync(path.join(fake.chatDir, "hero (2).png")), PNG);
  // The folder is held to as the chat's agent may use it.
  assert.deepEqual(fake.folders.at(-1), { held: "", options: { likeParent: true, chats: ["chat-1"] } });
});

test("an export goes into a folder that ends in / or is there, or to a path, its folders made as the agent may make them", async () => {
  const { fake, call } = setup();
  exporting("res://levels/one.tscn", Buffer.from("[gd_scene format=3]\n"));
  const use = { likeParent: true, chats: ["chat-1"] };
  assert.deepEqual((await call("export_file", { from: "res://levels/one.tscn", path: "out/scenes/" })).details, { files: [{ path: path.join("out", "scenes", "one.tscn") }] });
  assert.deepEqual(fake.folders.filter((f) => f.made), [{ made: "out", options: use }, { made: path.join("out", "scenes"), options: use }]);
  assert.deepEqual((await call("export_file", { from: "res://levels/one.tscn", path: "out" })).details, { files: [{ path: path.join("out", "one.tscn") }] }, "a folder that is there");
  assert.deepEqual((await call("export_file", { from: "res://levels/one.tscn", path: "out/level-1.tscn" })).details, { files: [{ path: path.join("out", "level-1.tscn") }] });
  assert.deepEqual((await call("export_file", { from: "res://levels/one.tscn", path: path.join(fake.chatDir, "copy.tscn") })).details, { files: [{ path: "copy.tscn" }] }, "absolute inside the chat's folder");
  assert.equal(readFileSync(path.join(fake.chatDir, "out/level-1.tscn"), "utf8"), "[gd_scene format=3]\n");
});

test("an export to a place outside the chat's folder is refused before the server is asked; one into a folder the agent may not use writes nothing", async () => {
  const { fake, call } = setup();
  const sent = calls("export_file");
  exporting("res://art/hero.png", PNG);
  await assert.rejects(call("export_file", { from: "res://art/hero.png", path: "../elsewhere/hero.png" }), /^Error: \.\.\/elsewhere\/hero\.png is not in this chat's folder: a file is saved only there\.$/);
  await assert.rejects(call("export_file", { from: "res://art/hero.png", path: "/tmp/" }), /^Error: \/tmp\/ is not in this chat's folder/);
  assert.deepEqual(sent(), [], "the server was asked nothing");
  mkdirSync(path.join(fake.chatDir, "closed"));
  fake.files.refuseFolder = "invalid";
  await assert.rejects(call("export_file", { from: "res://art/hero.png", path: "closed/" }), /^Error: res:\/\/art\/hero\.png could not be saved in this chat's folder: refused: closed$/);
  assert.deepEqual(readdirSync(path.join(fake.chatDir, "closed")), [], "nothing is written in it");
});

test("an export the server refuses, or cannot hand over, is a failed call and nothing is saved", async () => {
  const { fake, call } = setup();
  server.answers.set("export_file", { content: [{ type: "text", text: "res://art is a folder; export_file copies one file" }], isError: true });
  await assert.rejects(call("export_file", { from: "res://art" }), /^Error: res:\/\/art is a folder; export_file copies one file$/);
  server.answers.set("export_file", { content: [{ type: "text", text: JSON.stringify({ path: "res://gone.png", bytes: 3 }) }], isError: false });
  await assert.rejects(call("export_file", { from: "res://gone.png" }), /^Error: res:\/\/gone\.png could not be fetched from Godot: no such file: res:\/\/gone\.png$/);
  assert.deepEqual(readdirSync(fake.chatDir), []);
});
