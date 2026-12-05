import { existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import type { ContainerInfo, ContainerSpec, Docker, PullState, Reach } from "../../shared/docker-api.ts";

/**
 * What the unit tests stand in for: Docker for extensions (in memory, recording what it was asked), the portal a
 * server half is given (an Express router, what it offered and registered, a folder of its own), and the Godot
 * server's MCP endpoint (on loopback, answering from server/tools.json and from answers a test scripts). Nothing here
 * reaches a Docker daemon or a container.
 */

/** The Godot server's instructions and tools, as the extension relays them (server/tools.json). */
export const LISTED = JSON.parse(readFileSync(new URL("../server/tools.json", import.meta.url), "utf8")) as { instructions: string; tools: { name: string; description: string; inputSchema: Record<string, unknown> }[] };
export const TOOLS = LISTED.tools;

/** A container, with the networks it is on by name, each with its id, as inspect's `NetworkSettings.Networks` has them. */
type Kept = { spec: ContainerSpec; owner: string; id: string; running: boolean; exitCode: number; startedAt: string; logs: string; restarting: boolean; restarts: number; networks: Record<string, { NetworkID: string }> };

/**
 * Docker for extensions for one extension. A container made with a `NetworkMode` that names one of its networks is on
 * it, by that network's id. `reach` is where `networks.reach` says the portal reaches a container on one (127.0.0.1
 * and the port asked for, unless a test says), refused as Docker for extensions refuses it for a network or a
 * container there is none of and for a container not on the network, and with `reachFails` in those words.
 */
export function fakeDocker(options: { owner?: string; gpus?: string; noGpu?: string } = {}) {
  const owner = options.owner ?? "@pithagoras/godot";
  const containers = new Map<string, Kept>();
  const volumes = new Set<string>();
  const networks = new Map<string, { id: string; owner: string }>();
  const images = new Set<string>();
  const calls: string[] = [];
  let n = 0;
  const state = {
    /** What nvidia-smi prints in a probe, and the error Docker gives when it will not hand out a GPU. */
    gpus: options.gpus ?? "0, GPU-aaaa0000, NVIDIA GeForce RTX 3060, 11000, 12288\n1, GPU-bbbb1111, NVIDIA GeForce RTX 3060, 158, 12288\nOPTIX=toolkit\n",
    noGpu: options.noGpu,
    available: true,
    pullFails: undefined as string | undefined,
    reach: undefined as Reach | undefined,
    reachFails: undefined as string | undefined,
  };
  const refused = (status: number, message: string) => Object.assign(new Error(message), { status });
  const info = (name: string, kept: Kept): ContainerInfo => ({ name, id: kept.id, image: kept.spec.Image, state: kept.running ? "running" : "exited", status: "", owner: kept.owner, labels: (kept.spec.Labels as Record<string, string>) ?? {} });
  const docker: Docker = {
    available: async () => state.available,
    sharedNetwork: async () => "host",
    images: {
      present: async (image) => images.has(image),
      async ensure(image, onProgress?: (s: PullState) => void) {
        calls.push(`pull ${image}`);
        if (images.has(image)) return;
        if (state.pullFails) throw new Error(state.pullFails);
        onProgress?.({ active: true, line: "Downloading 10 MB/100 MB" });
        images.add(image);
        onProgress?.({ active: false, line: "done" });
      },
    },
    containers: {
      list: async () => [...containers].filter(([, k]) => k.owner === owner).map(([name, k]) => info(name, k)),
      get: async (name) => (containers.has(name) ? info(name, containers.get(name)!) : undefined),
      async create(name, spec) {
        calls.push(`create ${name}`);
        containers.delete(name);
        const mode = (spec.HostConfig as { NetworkMode?: string } | undefined)?.NetworkMode ?? "";
        const on = networks.get(mode);
        containers.set(name, { spec: structuredClone(spec), owner, id: `id${++n}`, running: false, exitCode: 0, startedAt: "", logs: "", restarting: false, restarts: 0, networks: on ? { [mode]: { NetworkID: on.id } } : {} });
        return info(name, containers.get(name)!);
      },
      async start(name) {
        calls.push(`start ${name}`);
        const kept = containers.get(name);
        if (!kept) throw Object.assign(new Error(`There is no container ${name}`), { status: 404 });
        if (name.endsWith("-probe")) {
          if (state.noGpu) throw new Error(state.noGpu);
          kept.logs = state.gpus;
          kept.exitCode = 0;
          return;
        }
        kept.running = true;
        kept.restarts = 0;
        kept.startedAt = `t${++n}`;
      },
      async stop(name) {
        calls.push(`stop ${name}`);
        const kept = containers.get(name);
        if (kept) kept.running = false;
      },
      async remove(name) {
        calls.push(`remove ${name}`);
        containers.delete(name);
      },
      logs: async (name) => containers.get(name)?.logs ?? "",
      async inspect(name) {
        const k = containers.get(name);
        if (!k) return undefined;
        return {
          Id: k.id,
          Config: { Image: k.spec.Image, Labels: k.spec.Labels ?? {} },
          HostConfig: k.spec.HostConfig,
          NetworkSettings: { Networks: k.networks },
          State: { Running: k.running, Restarting: k.restarting, ExitCode: k.exitCode, StartedAt: k.startedAt },
          RestartCount: k.restarts,
        };
      },
      update: async () => {},
      async exec(name, cmd) {
        calls.push(`exec ${name} ${cmd.join(" ")}`);
        if (!containers.get(name)?.running) throw Object.assign(new Error(`Container ${name} is not running`), { status: 409 });
        return { output: "", exitCode: 0, timedOut: false };
      },
      adopt: async (name) => info(name, containers.get(name)!),
    },
    volumes: {
      list: async () => [...volumes].map((name) => ({ name, owner })),
      async create(name) {
        calls.push(`volume ${name}`);
        volumes.add(name);
      },
      async remove(name) {
        calls.push(`remove volume ${name}`);
        volumes.delete(name);
      },
      adopt: async () => {},
    },
    networks: {
      async create(name) {
        calls.push(`network ${name}`);
        const there = networks.get(name);
        if (there && there.owner !== owner) throw refused(403, `${name} is ${there.owner || "no extension"}'s network, not ${owner}'s`);
        if (!there) networks.set(name, { id: `net${++n}`, owner });
        return { name, ...networks.get(name)! };
      },
      get: async (name) => (networks.has(name) ? { name, ...networks.get(name)! } : undefined),
      async reach(name, container, port) {
        calls.push(`reach ${name} ${container} ${port}`);
        if (!networks.has(name)) throw refused(404, `There is no network ${name}`);
        const kept = containers.get(container);
        if (!kept || kept.owner !== owner) throw refused(404, `There is no container ${container}`);
        if (!kept.networks[name]) throw refused(409, `${container} is not on ${name}`);
        if (state.reachFails) throw refused(0, state.reachFails);
        return state.reach ?? { host: "127.0.0.1", port };
      },
      async remove(name) {
        calls.push(`remove network ${name}`);
        const on = [...containers].filter(([, k]) => k.owner === owner && k.networks[name]);
        if (on.length) throw refused(403, `error while removing network: network ${name} has active endpoints (name:"${on[0][0]}")`);
        networks.delete(name);
      },
    },
  };
  /** A container someone else made, under `name`. */
  const foreign = (name: string, by = "") => containers.set(name, { spec: { Image: "x" }, owner: by, id: `id${++n}`, running: true, exitCode: 0, startedAt: "t0", logs: "", restarting: false, restarts: 0, networks: {} });
  return { docker, containers, volumes, networks, images, calls, state, foreign };
}

/**
 * A portal for the server half: an Express router, what it offered and registered, a folder of its own, and the folder
 * of the chat its tools are called in (`chatDir`), read and written through `files` as the portal's own functions do,
 * by a path from that folder. `chats.folder` gives that folder as the portal does, as it really is, while the chat
 * names it as it was given (`chat.workspace`, which a test can make a link). Every file opened is kept with the options
 * it was asked with (`opened`), and every folder made or held to (`folders`); `files.refuse` makes the next open throw a
 * refusal with that code, as the portal's checks do, and `files.refuseFolder` the holding of a folder (`identity`).
 */
export function fakePortal(docker?: Docker) {
  const dataDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "flair-godot-")));
  const chatDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "flair-godot-chat-")));
  const chat = { id: "chat-1", title: "", workspace: chatDir, status: "idle" };
  const opened: { rel: string; options: unknown }[] = [];
  const folders: { made?: string; held?: string; options: unknown }[] = [];
  const refused = (code: string, message: string) => Object.assign(new Error(message), { code });
  const files = {
    refuse: undefined as string | undefined,
    refuseFolder: undefined as string | undefined,
    open(base: string, rel: string, asked?: unknown) {
      opened.push({ rel, options: asked });
      if (files.refuse) throw refused(files.refuse, `refused: ${rel}`);
      if (path.isAbsolute(rel) || rel.split(/[/\\]/).includes("..")) throw refused("invalid", `not inside: ${rel}`);
      const full = path.join(base, rel);
      if (!existsSync(full)) throw refused("missing", `no such file: ${rel}`);
      if (!statSync(full).isFile()) throw refused("invalid", `not a plain file: ${rel}`);
      const { size, mtimeMs } = statSync(full);
      return { fd: openSync(full, "r"), size, name: path.basename(rel), mtime: mtimeMs, change: String(mtimeMs) };
    },
    makeFolder(base: string, rel: string, name: string, asked?: unknown) {
      folders.push({ made: path.join(rel, name), options: asked });
      const made = path.join(base, rel, name);
      if (existsSync(made)) throw refused("exists", `${name} is there already`);
      mkdirSync(made);
      return path.join(rel, name);
    },
    /** As the portal's: a folder that is there, or it is refused. */
    identity(base: string, rel: string, asked?: unknown) {
      folders.push({ held: rel, options: asked });
      if (files.refuseFolder) throw refused(files.refuseFolder, `refused: ${rel}`);
      const full = path.join(base, rel);
      if (!existsSync(full)) throw refused("missing", `no such folder: ${rel}`);
      const found = lstatSync(full, { bigint: true });
      if (!found.isDirectory()) throw refused("invalid", `not a folder: ${rel}`);
      return { dev: String(found.dev), ino: String(found.ino) };
    },
    /** As the portal's: never over something that is there, a name that is taken gets a number. */
    create(base: string, rel: string, name: string, data: Buffer) {
      const ext = path.extname(name);
      let made = name;
      for (let n = 2; existsSync(path.join(base, rel, made)); n++) made = `${name.slice(0, name.length - ext.length)} (${n})${ext}`;
      writeFileSync(path.join(base, rel, made), data, { flag: "wx" });
      return path.join(rel, made);
    },
  };
  const offered: (() => { name: string; description?: string }[])[] = [];
  const factories: ((pi: any, chat: any) => void)[] = [];
  const upgrades: ((...args: any[]) => void)[] = [];
  const lines: string[] = [];
  const counts = { reloads: 0 };
  const router = express.Router();
  const portal = {
    version: 1,
    extension: "@pithagoras/godot",
    executor: "host",
    log: (text: string) => void lines.push(text),
    dataDir: () => dataDir,
    router,
    http: { json: express.json, raw: express.raw, text: express.text, upgrade: (h: any) => void upgrades.push(h), endWithLogin: () => () => {}, send: () => {} },
    tools: { offer: (fn: any) => void offered.push(fn), exceptions: () => ({ byDefault: true, chats: [], routines: [] }) },
    chats: {
      extend: (fn: any) => void factories.push(fn),
      reload: async () => {
        counts.reloads++;
        return { reloaded: 0, waiting: 0 };
      },
      folder: (id: string) => {
        if (id !== chat.id) throw new Error(`no chat ${id}`);
        return realpathSync(chat.workspace);
      },
    },
    extensions: { use: () => docker },
    files,
  };
  /** The tools a chat's pi would be given now. */
  const registered = () => {
    const tools: any[] = [];
    for (const f of factories) f({ registerTool: (t: any) => tools.push(t) }, chat);
    return tools;
  };
  const listed = () => offered.flatMap((fn) => fn());
  return { portal: portal as any, dataDir, lines, counts, registered, listed, upgrades, router, chat, chatDir, files, opened, folders };
}

/**
 * The Godot server, standing in: its MCP endpoint, answering what a test scripts, its /api/state, and its pages, each
 * only with the token it checks (a text, or what reads the one the extension made).
 */
export async function fakeMcp(token: string | (() => string)) {
  const expected = () => (typeof token === "string" ? token : token());
  const seen: { method: string; params: any; auth?: string }[] = [];
  /** The paths it was asked for besides /mcp and /api/state, in order. */
  const served: string[] = [];
  const answers = new Map<string, any>();
  /** The files the portal sent (POST /api/files/stage), by the id answered, with the headers they came with. */
  const staged = new Map<string, { bytes: Buffer; headers: http.IncomingHttpHeaders }>();
  /** The project's files the portal may fetch (GET /api/files/download), by res:// path. */
  const project = new Map<string, Buffer>();
  let instructions = LISTED.instructions;
  let tools = TOOLS;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      if (req.headers.authorization !== `Bearer ${expected()}`) {
        res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "not connected" }));
        return;
      }
      if (req.url === "/api/files/stage" && req.method === "POST") {
        const id = `staged${staged.size + 1}`;
        staged.set(id, { bytes: Buffer.concat(chunks), headers: req.headers });
        return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ staged: id, bytes: Buffer.concat(chunks).length }));
      }
      if (req.url?.startsWith("/api/files/download?")) {
        const asked = new URL(req.url, "http://x").searchParams.get("path") ?? "";
        const file = project.get(asked);
        if (!file) return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: `no such file: ${asked}` }));
        return void res.writeHead(200, { "content-type": "application/octet-stream" }).end(file);
      }
      if (req.url === "/api/state") {
        return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ready: true, editor: "running", project: "starter", renderer: "forward_plus", busy: null, restarts: 0, adapter: "NVIDIA GeForce RTX 3060", godot: "4.7.2.stable", log: [{ line: "the activity log" }] }));
      }
      if (req.url !== "/mcp") {
        served.push(req.url!);
        return void res.writeHead(200, { "content-type": "text/html" }).end(`<p>viewer at ${req.url}</p>`);
      }
      const msg = JSON.parse(body);
      seen.push({ method: msg.method, params: msg.params, auth: req.headers.authorization });
      const reply = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
      if (msg.method === "initialize") return reply({ protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, instructions, serverInfo: { name: "godot-server", version: "4.7.2.stable" } });
      if (msg.method === "ping") return reply({});
      if (msg.method === "tools/list") return reply({ tools });
      if (msg.method === "tools/call") {
        const scripted = answers.get(msg.params.name);
        if (scripted === "hang") return;
        if (scripted === "rpc-error") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unknown tool 'nope'" } }));
        if (scripted === "not-json") return res.writeHead(502, { "content-type": "text/plain" }).end("bad gateway");
        return reply(scripted ?? { content: [{ type: "text", text: "{}" }], isError: false });
      }
      res.writeHead(200).end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } }));
    });
  });
  // The stream: a WebSocket that answers with a greeting, with the headers it came with kept.
  const upgrades: { url?: string; headers: http.IncomingHttpHeaders }[] = [];
  server.on("upgrade", (req, socket) => {
    upgrades.push({ url: req.url, headers: req.headers });
    socket.on("error", () => {});
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\nhello from the stream");
    socket.end();
  });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    seen,
    served,
    upgrades,
    answers,
    staged,
    project,
    setInstructions: (text: string) => void (instructions = text),
    setTools: (next: typeof TOOLS) => void (tools = next),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
