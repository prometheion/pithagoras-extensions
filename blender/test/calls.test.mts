import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test } from "node:test";
import { mcpClient } from "../../shared/mcp.ts";
import { relay } from "../../shared/relay.ts";
import { ACTS, LABELS } from "../src/labels.ts";
import { blenderCalls, EXPORTS, MAX_EXPORT, RENDERS } from "../src/server/calls.ts";
import { BUNDLED, fakeMcp, fakePortal, scratch } from "./fakes.mts";

/**
 * What the extension does around a call of Blender's tools, in the chat it is made in: a render shown in the chat, an
 * export copied into the chat's folder, and a script of the agent's run by its path.
 */

/** A PNG's first bytes, which is what the portal tells a picture by. */
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** Where the portal reaches the server for a file, beside the MCP calls: the fake server's port, unless a test says. */
async function setup(port?: number) {
  const server = await fakeMcp("tok");
  const fake = fakePortal();
  const mcp = mcpClient({ url: async () => server.url, token: () => "tok" });
  const tools = relay({ portal: fake.portal, prefix: "blender", app: "Blender", mcp, bundled: BUNDLED, labels: LABELS, acts: ACTS, installedFile: path.join(fake.dataDir, "installed"), calls: blenderCalls(fake.portal, { address: async () => ({ host: "127.0.0.1", port: port ?? server.port }), token: () => "tok" }) });
  tools.setInstalled(true);
  const tool = (name: string) => fake.registered().find((t) => t.name === `blender_${name}`);
  /** A call as pi makes it: the arguments prepared (what the guard is then shown), then the tool run with them. */
  const call = async (name: string, params: Record<string, unknown>) => {
    const t = tool(name);
    return t.execute("c", t.prepareArguments ? t.prepareArguments(params) : params);
  };
  const sent = (name: string) => server.seen.filter((s) => s.method === "tools/call" && s.params.name === name).map((s) => s.params.arguments);
  server.answers.render = () => ({ content: [{ type: "text", text: '{\n "path": "/data/renders/hero.png",\n "engine": "CYCLES"\n}' }, { type: "image", data: PNG.toString("base64"), mimeType: "image/png" }], isError: false });
  return { server, fake, tool, call, sent };
}

test("a render is put in the chat's folder, under a name of the extension's, and the call gives it to the chat", async () => {
  const { fake, call, sent } = await setup();
  const result = await call("render", { samples: 16 });
  assert.deepEqual(sent("render"), [{ samples: 16, return_image: true }]);
  const [file] = result.details.files;
  assert.match(file.path, new RegExp(`^${RENDERS}/render-\\d{8}-\\d{6}-[0-9a-f]{6}\\.png$`));
  assert.equal(file.title, "hero.png", "titled with the file the server rendered to");
  assert.deepEqual(readFileSync(path.join(fake.chatDir, file.path)), PNG);
  // The model gets what the server gave, the picture among it, and where the chat's copy is.
  assert.deepEqual(result.content.slice(0, 2).map((p: any) => p.type), ["text", "image"]);
  assert.equal(result.content[1].data, PNG.toString("base64"));
  assert.equal(result.content[2].text, `Shown to the person in the chat, and saved in the chat's folder as ${file.path}.`);
  // A second one is a file of its own, beside the first, in the folder that is there now.
  const again = await call("render", {});
  assert.notEqual(again.details.files[0].path, file.path);
  // The folder is made and held to as the chat's agent would use it, and as a folder of that name, not a link.
  const use = { likeParent: true, chats: ["chat-1"] };
  assert.deepEqual(fake.folders.slice(0, 2), [{ made: RENDERS, options: use }, { held: RENDERS, options: { ...use, direct: true } }]);
});

test("a model that asks for no picture gets none, and the person still sees the render", async () => {
  const { fake, call, sent } = await setup();
  const result = await call("render", { return_image: false });
  assert.deepEqual(sent("render"), [{ return_image: true }], "the server is asked for the picture all the same");
  assert.deepEqual(result.content.map((p: any) => p.type), ["text", "text"]);
  assert.deepEqual(readFileSync(path.join(fake.chatDir, result.details.files[0].path)), PNG);
});

test("a render that cannot be put in the chat's folder is still the model's, which is told why the chat lacks it", async () => {
  const { fake, call } = await setup();
  fake.files.makeFolder = () => {
    throw Object.assign(new Error("read-only file system"), { code: "failed" });
  };
  const result = await call("render", {});
  assert.deepEqual(result.details, {});
  assert.equal(result.content[1].type, "image");
  assert.equal(result.content[2].text, "The render could not be shown in the chat: read-only file system");
  assert.match(fake.logs.join("\n"), /could not put a render in the chat's folder: read-only file system/);
});

test("a render is not written into a folder of that name the agent may not use, or into a link", async () => {
  const { fake, call } = await setup();
  // A folder closed to the agent, which it renamed onto the name: the portal refuses to hold to it.
  mkdirSync(path.join(fake.chatDir, RENDERS));
  fake.files.refuseFolder = "invalid";
  const closed = await call("render", {});
  assert.deepEqual(closed.details, {});
  assert.equal(closed.content[2].text, `The render could not be shown in the chat: refused: ${RENDERS}`);
  assert.deepEqual(readdirSync(path.join(fake.chatDir, RENDERS)), [], "nothing is written in it");
  // A link to another folder, in its place.
  fake.files.refuseFolder = undefined;
  const elsewhere = scratch("flair-elsewhere-");
  const { fake: other, call: callOther } = await setup();
  symlinkSync(elsewhere, path.join(other.chatDir, RENDERS));
  const linked = await callOther("render", {});
  assert.deepEqual(linked.details, {});
  assert.deepEqual(readdirSync(elsewhere), [], "nothing is written where the link leads");
});

test("a render that failed fails the call, and nothing is put in the chat's folder", async () => {
  const { server, fake, call } = await setup();
  server.answers.render = () => ({ content: [{ type: "text", text: "ValueError: scene has no active camera" }], isError: true });
  await assert.rejects(call("render", {}), /scene has no active camera/);
  assert.throws(() => readFileSync(path.join(fake.chatDir, RENDERS)), /ENOENT/);
});

test("the other tools' calls go to the server as the model gave them, and come back as the server answered", async () => {
  const { server, call, sent } = await setup();
  server.answers.preview = () => ({ content: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }], isError: false });
  const result = await call("preview", { return_image: true });
  assert.deepEqual(sent("preview"), [{ return_image: true }]);
  assert.deepEqual(result, { content: [{ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" }], details: {} });
});

test("only execute_code's arguments are prepared before the guard: the other tools' are what the model gave", async () => {
  const { fake } = await setup();
  assert.deepEqual(fake.registered().filter((t) => t.prepareArguments).map((t) => t.name), ["blender_execute_code"]);
});

/** A .glb's first bytes and some binary after them: not text, so nothing could have read it as text on the way. */
const GLB = Buffer.concat([Buffer.from("glTF", "latin1"), Buffer.from([2, 0, 0, 0, 0, 255, 10, 13, 0])]);

/** export as the server answers it: the files it wrote, the export first, each kept in the server's data folder. */
function exporting(server: Awaited<ReturnType<typeof fakeMcp>>, files: [string, Buffer][]) {
  for (const [file, bytes] of files) server.data.set(file, bytes);
  const answer = { path: `/data/${files[0][0]}`, bytes: files[0][1].length, files: files.map(([file, bytes]) => ({ path: file, bytes: bytes.length })) };
  server.answers.export = () => ({ content: [{ type: "text", text: JSON.stringify(answer, null, 1) }], isError: false });
}

test("an export is fetched from the server as it is and copied into the chat's folder, under a name of the extension's, which the call gives the chat", async () => {
  const { server, fake, tool, call, sent } = await setup();
  assert.deepEqual(tool("export").guard, { outside: true }, "it writes only in a folder of its own, never where the agent's instructions are loaded from");
  exporting(server, [["exports/cube.glb", GLB]]);
  const result = await call("export", { format: "glb", path: "exports/cube.glb" });
  assert.deepEqual(sent("export"), [{ format: "glb", path: "exports/cube.glb" }], "the server is asked as the model asked");
  assert.deepEqual(server.downloads, ["exports/cube.glb"]);
  const [file] = result.details.files;
  assert.match(file.path, new RegExp(`^${EXPORTS}/export-\\d{8}-\\d{6}-[0-9a-f]{6}\\.glb$`));
  assert.equal(file.title, "cube.glb", "titled with the file the server exported to");
  assert.deepEqual(readFileSync(path.join(fake.chatDir, file.path)), GLB, "the bytes as they are");
  assert.deepEqual(result.content, [{ type: "text", text: `Exported, and copied into your own files as ${file.path} (13 bytes), where the person sees it in the chat.` }]);
  // The folder is made and held to as the chat's agent would use it, and as a folder of that name, not a link.
  const use = { likeParent: true, chats: ["chat-1"] };
  assert.deepEqual(fake.folders, [{ made: EXPORTS, options: use }, { held: EXPORTS, options: { ...use, direct: true } }]);
  // A second one is a file of its own, beside the first: nothing is written over.
  const again = await call("export", { format: "glb", path: "exports/cube.glb" });
  assert.notEqual(again.details.files[0].path, file.path);
  assert.equal(readdirSync(path.join(fake.chatDir, EXPORTS)).length, 2);
});

test("the copy keeps the export's own extension, and takes its format's where the path the agent gave has another", async () => {
  const { server, call } = await setup();
  exporting(server, [["exports/scene.usdc", GLB]]);
  assert.match((await call("export", { format: "usd", path: "exports/scene.usdc" })).details.files[0].path, /^blender-exports\/export-[-\d]+-[0-9a-f]{6}\.usdc$/);
  exporting(server, [["exports/scene.md", GLB]]);
  assert.match((await call("export", { format: "stl", path: "exports/scene.md" })).details.files[0].path, /^blender-exports\/export-[-\d]+-[0-9a-f]{6}\.stl$/);
});

test("an export of several files is copied as a folder of its own, each file beside the export under the name it is referred to by", async () => {
  const { server, fake, call } = await setup();
  const gltf = Buffer.from('{"buffers":[{"uri":"scene.bin"}],"images":[{"uri":"textures/wood.png"}]}');
  const bin = Buffer.from([0, 1, 2, 3, 255]);
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  exporting(server, [["exports/scene.gltf", gltf], ["exports/scene.bin", bin], ["exports/textures/wood.png", png]]);
  const result = await call("export", { format: "gltf", path: "exports/scene.gltf" });
  const paths = result.details.files.map((f: { path: string }) => f.path);
  const folder = path.dirname(paths[0]);
  assert.match(folder, /^blender-exports\/export-\d{8}-\d{6}-[0-9a-f]{6}$/);
  assert.deepEqual(paths, [`${folder}/scene.gltf`, `${folder}/scene.bin`, `${folder}/textures/wood.png`]);
  assert.deepEqual(result.details.files, paths.map((p: string) => ({ path: p })));
  for (const [p, bytes] of [[paths[0], gltf], [paths[1], bin], [paths[2], png]] as const) assert.deepEqual(readFileSync(path.join(fake.chatDir, p)), bytes);
  assert.equal(result.content[0].text, `Exported as 3 files, copied into your own files (${gltf.length + 5 + 8} bytes in all), where the person sees them in the chat: ${paths.join(", ")}. The export itself is ${paths[0]}; the others are what it refers to, beside it.`);
  // Each folder on the way is made and held to as the chat's agent would use it; only the first must be no link.
  const use = { likeParent: true, chats: ["chat-1"] };
  assert.deepEqual(fake.folders.filter((f) => f.held).map((f) => [f.held, f.options]), [
    [EXPORTS, { ...use, direct: true }],
    [folder, use],
    [EXPORTS, { ...use, direct: true }],
    [folder, use],
    [EXPORTS, { ...use, direct: true }],
    [folder, use],
    [`${folder}/textures`, use],
  ]);
});

test("an export over the limit, or with a file Blender names outside its folder or hidden, is not fetched, and nothing is copied", async () => {
  const { server, fake, call } = await setup();
  server.answers.export = () => ({ content: [{ type: "text", text: JSON.stringify({ files: [{ path: "exports/huge.glb", bytes: MAX_EXPORT - 1 }, { path: "exports/huge.bin", bytes: 2 }] }) }], isError: false });
  await assert.rejects(call("export", { format: "gltf", path: "exports/huge.gltf" }), new RegExp(`^Error: The export is ${MAX_EXPORT + 1} bytes, over the ${MAX_EXPORT} bytes \\(256 MB\\) copied into your own files\\. It is in Blender's data folder only, as exports/huge\\.glb\\.$`));
  for (const odd of ["secret.key", "../scenes/island.blend", ".pi/extensions/x.ts", "textures/.hidden.png", "/etc/passwd"]) {
    const first = odd === "secret.key" ? "/etc/scene.gltf" : "exports/scene.gltf";
    server.answers.export = () => ({ content: [{ type: "text", text: JSON.stringify({ files: [{ path: first, bytes: 1 }, { path: odd.startsWith("/") ? odd : `exports/${odd}`, bytes: 1 }] }) }], isError: false });
    await assert.rejects(call("export", { format: "gltf", path: "exports/scene.gltf" }), /^Error: Blender said the export wrote .*, which is not beside it or is hidden: nothing was copied into your own files\.$/, odd);
  }
  assert.deepEqual(server.downloads, [], "nothing was fetched");
  assert.throws(() => readdirSync(path.join(fake.chatDir, EXPORTS)), /ENOENT/, "nothing was copied");
});

test("an export a file of which cannot be fetched fails the call, and nothing is copied", async () => {
  const { server, fake, call } = await setup();
  exporting(server, [["exports/scene.gltf", GLB], ["exports/scene.bin", GLB]]);
  server.data.delete("exports/scene.bin");
  await assert.rejects(call("export", { format: "gltf", path: "exports/scene.gltf" }), /^Error: exports\/scene\.bin could not be fetched from Blender: no such file: exports\/scene\.bin$/);
  assert.throws(() => readdirSync(path.join(fake.chatDir, EXPORTS)), /ENOENT/);
});

test("an export is not copied into a folder of that name the agent may not use, or into a link", async () => {
  const { server, fake, call } = await setup();
  exporting(server, [["exports/cube.glb", GLB]]);
  mkdirSync(path.join(fake.chatDir, EXPORTS));
  fake.files.refuseFolder = "invalid";
  await assert.rejects(call("export", { format: "glb", path: "exports/cube.glb" }), new RegExp(`^Error: exports/cube\\.glb could not be copied into this chat's folder: refused: ${EXPORTS}$`));
  assert.deepEqual(readdirSync(path.join(fake.chatDir, EXPORTS)), [], "nothing is written in it");
  const elsewhere = scratch("flair-elsewhere-");
  const other = await setup();
  exporting(other.server, [["exports/cube.glb", GLB]]);
  symlinkSync(elsewhere, path.join(other.fake.chatDir, EXPORTS));
  await assert.rejects(other.call("export", { format: "glb", path: "exports/cube.glb" }), /could not be copied into this chat's folder: not a folder of its own/);
  assert.deepEqual(readdirSync(elsewhere), [], "nothing is written where the link leads");
});

test("an export that failed fails the call, and nothing is fetched or copied", async () => {
  const { server, fake, call } = await setup();
  server.answers.export = () => ({ content: [{ type: "text", text: "ValueError: unsupported format 'max'" }], isError: true });
  await assert.rejects(call("export", { format: "max", path: "exports/x.max" }), /unsupported format 'max'/);
  assert.deepEqual(server.downloads, []);
  assert.throws(() => readdirSync(path.join(fake.chatDir, EXPORTS)), /ENOENT/);
});

test("a server that stops answering between the export and the copy is Blender not running", async () => {
  const gone = http.createServer();
  await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
  const port = (gone.address() as AddressInfo).port;
  await new Promise((resolve) => gone.close(resolve));
  const { server, call } = await setup(port);
  exporting(server, [["exports/cube.glb", GLB]]);
  await assert.rejects(call("export", { format: "glb", path: "exports/cube.glb" }), /^Error: Blender is not running\. The person can start it in Settings → Blender\.$/);
});

const TREES = "for i in range(ARGS['count']):\n    print(i)\n";

test("a script is run by its path: read in the portal as the chat's agent before the guard looks, and the call is its text and args", async () => {
  const { fake, tool, call, sent, server } = await setup();
  server.answers.execute_code = () => ({ content: [{ type: "text", text: "made 3" }], isError: false });
  mkdirSync(path.join(fake.chatDir, "scripts"));
  writeFileSync(path.join(fake.chatDir, "scripts/trees.py"), TREES);
  // What the guard holds the call to, and shows the person it asks about it: the code that runs, not a path.
  const prepared = tool("execute_code").prepareArguments({ path: "scripts/trees.py", args: { count: 3 } });
  assert.deepEqual(prepared, { args: { count: 3 }, code: TREES, script_name: "scripts/trees.py" });
  assert.deepEqual(fake.reads, [{ rel: path.join("scripts", "trees.py"), options: { likeParent: true, chats: ["chat-1"] } }], "read as the chat's agent");
  const result = await tool("execute_code").execute("c1", prepared);
  assert.deepEqual(result, { content: [{ type: "text", text: "made 3" }], details: {} });
  assert.deepEqual(sent("execute_code"), [prepared]);
  // Absolute inside the chat's folder is the same file, and the server is given its name in the folder, not a path of
  // the portal's machine.
  await call("execute_code", { path: path.join(fake.chatDir, "scripts/trees.py"), read_only: true });
  assert.deepEqual(sent("execute_code")[1], { read_only: true, code: TREES, script_name: "scripts/trees.py" });
});

test("a script is found by a path through the link the chat's workspace is named by", async () => {
  const { fake, call, sent, server } = await setup();
  server.answers.execute_code = () => ({ content: [{ type: "text", text: "ok" }], isError: false });
  mkdirSync(path.join(fake.chatDir, "scripts"));
  writeFileSync(path.join(fake.chatDir, "scripts/trees.py"), TREES);
  const link = path.join(scratch("flair-link-"), "workspace");
  symlinkSync(fake.chatDir, link);
  fake.chat.workspace = link;
  await call("execute_code", { path: path.join(link, "scripts/trees.py") });
  assert.deepEqual(sent("execute_code"), [{ code: TREES, script_name: "scripts/trees.py" }]);
  assert.deepEqual(fake.reads.map((r) => r.rel), [path.join("scripts", "trees.py")]);
});

test("code written inline goes to the server as it is, and nothing of the chat's folder is read", async () => {
  const { fake, call, sent, server } = await setup();
  server.answers.execute_code = () => ({ content: [{ type: "text", text: "(no output)" }], isError: false });
  await call("execute_code", { code: "bpy.ops.mesh.primitive_cube_add()" });
  assert.deepEqual(sent("execute_code"), [{ code: "bpy.ops.mesh.primitive_cube_add()" }]);
  assert.deepEqual(fake.reads, []);
});

test("a script outside the chat's folder, one that is not there, one the agent may not read, code beside a path, and neither are refused before Blender is asked", async () => {
  const { fake, call, sent } = await setup();
  const run = (params: Record<string, unknown>) => call("execute_code", params);
  await assert.rejects(run({ path: "../other-agent/secret.py" }), /^Error: \.\.\/other-agent\/secret\.py is not in this chat's folder: only a script there can be run\. Save it there first\.$/);
  await assert.rejects(run({ path: "/etc/passwd" }), /\/etc\/passwd is not in this chat's folder/);
  assert.deepEqual(fake.reads, [], "nothing outside it is read");
  await assert.rejects(run({ path: "nope.py" }), /^Error: There is no file nope\.py in this chat's folder\.$/);
  writeFileSync(path.join(fake.chatDir, "closed.py"), "print(1)\n");
  fake.files.refuse = "invalid";
  await assert.rejects(run({ path: "closed.py" }), /^Error: closed\.py is not a file this chat's agent may read\.$/);
  fake.files.refuse = undefined;
  writeFileSync(path.join(fake.chatDir, "blob.py"), Buffer.from([0, 1, 2]));
  await assert.rejects(run({ path: "blob.py" }), /blob\.py is not a text file, or is over 1 MB/);
  await assert.rejects(run({ path: "closed.py", code: "print(2)" }), /Give code or path, not both/);
  await assert.rejects(run({}), /^Error: Give code, the Python to run, or path, a \.py script in this chat's folder\.$/);
  assert.deepEqual(sent("execute_code"), [], "Blender was asked nothing");
});

test("only a .py script outside hidden folders is run: not a place secrets are kept, nor the primary user's notes", async () => {
  const { fake, call, sent } = await setup();
  const files = [".env", ".env.py", ".secrets/run.py", ".ssh/config.py", "keys/.hidden.py", "auth.json", "github-token", "credentials", "MEMORY.md", "notes.txt"];
  for (const file of files) {
    mkdirSync(path.dirname(path.join(fake.chatDir, file)), { recursive: true });
    writeFileSync(path.join(fake.chatDir, file), "TOKEN = 'kept'\n");
    await assert.rejects(call("execute_code", { path: file }), new RegExp(`^Error: ${file.replace(/\./g, "\\.")} is not a script that can be run: only a \\.py file is, in no hidden folder and with no hidden name\\.$`), file);
  }
  assert.deepEqual(fake.reads, [], "none of them is read");
  assert.deepEqual(sent("execute_code"), []);
});

test("a script's error comes back as the server tells it, naming the file and the line", async () => {
  const { fake, call, server } = await setup();
  writeFileSync(path.join(fake.chatDir, "broken.py"), "x = 1\nraise ValueError(x)\n");
  server.answers.execute_code = (args) => ({ content: [{ type: "text", text: `Traceback (most recent call last):\n  File "${args.script_name}", line 2, in <module>\nValueError: 1` }], isError: true });
  await assert.rejects(call("execute_code", { path: "broken.py" }), /File "broken\.py", line 2, in <module>\nValueError: 1/);
});
