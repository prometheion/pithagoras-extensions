import { randomBytes } from "node:crypto";
import path from "node:path";
import type { Chat, ServerPortal } from "@pithagoras/extension-api/server";
import { inChatFolder, refusal } from "../../../shared/chat-folder";
import type { CallHooks, Part } from "../../../shared/relay";
import { ask, failure, sizeOf, type AppServer } from "../../../shared/server-request";

/**
 * What the extension does around a call of Blender's tools, in the chat it is made in (shared/relay.ts, `calls`).
 *
 * `render`: the picture is the person's as well as the model's. The server is always asked for it, and it is put in
 * the chat's folder (`RENDERS`, under a name made here, never one the server or the agent chose), which the call
 * names in its `details.files`, as any tool names a file it gave: the chat shows it under the call, in its picture
 * viewer and in voice mode's pictures. The model gets it as before, unless it asked for none (`return_image: false`),
 * and is told where it was put. One that cannot be put there is still the model's, which is told why the chat does
 * not show it.
 *
 * `export`: the file is the agent's to use as much as the person's to see. The server writes it in its data folder and
 * says which files the export wrote (the export, and beside it what it refers to: a .gltf's .bin and textures, an
 * .obj's .mtl); their bytes are fetched here (`GET /api/files/download`), as they are, never through the model as
 * base64, at most MAX_EXPORT of them in all, and copied into the chat's folder, in `EXPORTS`: one file under a name made
 * here, several in a folder of their own under a name made here, beside each other under the names they refer to each
 * other by, none of them hidden. Each folder is held to what the agent may use, as for a render, and the call names
 * the files in its `details.files`, so the chat shows them under the call. The model is told where they are, to give
 * them to other tools (Godot's `godot_import_file`). Nothing is copied until every file is fetched; an export that
 * cannot be copied fails the call, and the model is told why and where it is in Blender's data folder.
 *
 * `execute_code` with a `path`: a script in the agent's own files, which it writes once and edits there, run in
 * place of code written inline. The file is read here, in the portal, as the chat's agent (`likeParent` for that
 * chat: what the sandbox closes to the agent is refused, as is anything outside the chat's folder), before the guard
 * looks at the call (`prepare`), which is then the script's text, as `code`, and its path in the chat's folder
 * (`script_name`), the name it runs under on the server, so that an error names the file and the line. So what the
 * guard holds the call to, and what the person is shown when it asks them about it after a suspected prompt
 * injection, is the code that runs and its args, not the name of a file that may say anything by the time it runs.
 * The container never mounts the agent's files, and reads none of them.
 *
 * Shown no path, the guard does not hold the call to what it keeps by a path's name from somebody who is not the
 * primary user (a place secrets are kept: `.env`, `.ssh/`, `.secrets/`, `auth.json`, a `token` or `credentials` file;
 * the primary user's private notes). So a script is a .py file, in no hidden folder and with no hidden name, which
 * none of those is.
 */

/** The folder in a chat's folder that Blender's renders are put in, for the chat to show them. */
export const RENDERS = "blender-renders";

/** The folder in a chat's folder that Blender's exports are copied into, for the agent's other tools and the chat. */
export const EXPORTS = "blender-exports";

/** The most an export copies into the chat's folder, all its files together: what Godot's import_file takes. */
export const MAX_EXPORT = 256 * 1024 ** 2;

/** The extensions of the files an export writes, which its copy keeps; another (a path the agent gave oddly) is its format's. */
const MODELS = new Set([".glb", ".gltf", ".fbx", ".obj", ".usd", ".usda", ".usdc", ".usdz", ".stl"]);

/** A name made here: what it is, the time, and something that tells two in one second apart. */
const madeName = (kind: string): string => `${kind}-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${randomBytes(3).toString("hex")}`;

/** The name of the file the server rendered to, from its answer's text (`{"path": "/data/renders/…"}`), for the chat's title. */
function renderedName(parts: Part[]): string | undefined {
  for (const part of parts) {
    if (part.type !== "text") continue;
    try {
      const said = JSON.parse(part.text) as { path?: unknown };
      if (typeof said.path === "string" && said.path) return path.posix.basename(said.path);
    } catch {
      // Not the server's JSON: no title.
    }
  }
  return undefined;
}

/** Whether a path in the chat's folder, relative to it, is one of a script that is run: see above. */
const runnable = (rel: string): boolean => rel.endsWith(".py") && !rel.split(path.sep).some((name) => name.startsWith("."));

/** A file the server says an export wrote: its path from the data folder, and its size. */
interface Written {
  path: string;
  bytes: number;
}

export function blenderCalls(portal: ServerPortal, server: AppServer): Record<string, CallHooks> {
  /** What the chat's agent may use, as the portal holds `files` to it for that chat. */
  const use = (chat: Chat) => ({ likeParent: true, chats: [chat.id] });

  /** The script `given`, read as the chat's agent would read it: its path in the chat's folder, and its text. */
  function script(chat: Chat, given: string): { rel: string; text: string } {
    const base = portal.chats.folder(chat.id);
    const rel = inChatFolder(chat, base, given);
    if (!rel) throw new Error(`${given} is not in this chat's folder: only a script there can be run. Save it there first.`);
    if (!runnable(rel)) throw new Error(`${given} is not a script that can be run: only a .py file is, in no hidden folder and with no hidden name.`);
    let read;
    try {
      read = portal.files.read(base, rel, use(chat));
    } catch (e) {
      if (refusal(e) === "missing") throw new Error(`There is no file ${given} in this chat's folder.`);
      if (refusal(e) === "invalid") throw new Error(`${given} is not a file this chat's agent may read.`);
      throw new Error(`${given} could not be read: ${(e as Error).message}`);
    }
    if (read.binary) throw new Error(`${given} is not a text file, or is over 1 MB.`);
    return { rel, text: read.content };
  }

  /**
   * Writes `bytes` into the chat's folder as `name` in `folder` (RENDERS or EXPORTS, and in it the folders of an
   * export), and returns where, from the chat's folder. Each folder on the way is made where it is not there, and held
   * to what the chat's agent may use, as it is for what is read for it: one closed to the agent, which it could have
   * renamed onto the name, is refused (`invalid`), as is a link in place of the first, and nothing is written in it.
   * Between that look and the write a folder could still be swapped; `files.create` takes no `FolderUse` to hold it to
   * as it writes. A name that is taken gets a number.
   */
  function keep(chat: Chat, folder: string, name: string, bytes: Buffer): string {
    const base = portal.chats.folder(chat.id);
    let at = "";
    for (const [i, part] of folder.split("/").entries()) {
      try {
        portal.files.makeFolder(base, at, part, use(chat));
      } catch (e) {
        if (refusal(e) !== "exists") throw e;
      }
      at = at ? path.join(at, part) : part;
      portal.files.identity(base, at, i === 0 ? { ...use(chat), direct: true } : use(chat));
    }
    return portal.files.create(base, at, name, bytes);
  }

  /**
   * Copies the files an export wrote into the chat's folder (see above): each one's path there, the export first, and
   * all their bytes. Nothing is written until every file is fetched.
   */
  async function copy(chat: Chat, files: Written[], format: string, signal?: AbortSignal): Promise<{ paths: string[]; bytes: number }> {
    const [main] = files;
    const total = files.reduce((n, f) => n + f.bytes, 0);
    if (total > MAX_EXPORT) throw new Error(`The export is ${total} bytes, over the ${MAX_EXPORT} bytes (256 MB) copied into your own files. It is in Blender's data folder only, as ${main.path}.`);
    // Each one's place beside the export, as on the server: never above it, in no hidden folder, with no hidden name.
    const beside = files.map((f) => path.posix.relative(path.posix.dirname(main.path), f.path));
    const odd = beside.find((rel) => rel.split("/").some((name) => !name || name.startsWith(".")));
    if (odd !== undefined) throw new Error(`Blender said the export wrote ${odd}, which is not beside it or is hidden: nothing was copied into your own files.`);
    const fetched: Buffer[] = [];
    let bytes = 0;
    for (const f of files) {
      const answer = await ask(server, "GET", `/api/files/download?path=${encodeURIComponent(f.path)}`, undefined, MAX_EXPORT - bytes, signal);
      if (answer.status !== 200) throw new Error(`${f.path} could not be fetched from Blender: ${failure(answer)}`);
      fetched.push(answer.data);
      bytes += answer.data.length;
    }
    try {
      if (files.length === 1) {
        const ext = path.posix.extname(main.path).toLowerCase();
        return { paths: [keep(chat, EXPORTS, `${madeName("export")}${MODELS.has(ext) ? ext : `.${format}`}`, fetched[0])], bytes };
      }
      const folder = path.posix.join(EXPORTS, madeName("export"));
      return { paths: beside.map((rel, i) => keep(chat, path.posix.join(folder, path.posix.dirname(rel)), path.posix.basename(rel), fetched[i])), bytes };
    } catch (e) {
      throw new Error(`${main.path} could not be copied into this chat's folder: ${(e as Error).message}`);
    }
  }

  return {
    execute_code: {
      prepare(params, chat) {
        if (params.path === undefined) return params;
        if (params.code !== undefined) throw new Error("Give code or path, not both.");
        const { path: given, ...rest } = params;
        const { rel, text } = script(chat, String(given));
        return { ...rest, code: text, script_name: rel };
      },
      arguments(params) {
        if (typeof params.code !== "string") throw new Error("Give code, the Python to run, or path, a .py script in this chat's folder.");
        return params;
      },
    },
    render: {
      arguments: (params) => ({ ...params, return_image: true }),
      answer(parts, params, chat) {
        const picture = parts.find((p) => p.type === "image");
        const model = params.return_image === false ? parts.filter((p) => p.type === "text") : parts;
        if (!picture) return { content: model, details: {} };
        let rel: string;
        try {
          rel = keep(chat, RENDERS, `${madeName("render")}.png`, Buffer.from(picture.data, "base64"));
        } catch (e) {
          portal.log(`could not put a render in the chat's folder: ${(e as Error).message}`);
          return { content: [...model, { type: "text", text: `The render could not be shown in the chat: ${(e as Error).message}` }], details: {} };
        }
        const title = renderedName(parts);
        return {
          content: [...model, { type: "text", text: `Shown to the person in the chat, and saved in the chat's folder as ${rel}.` }],
          details: { files: [{ path: rel, ...(title ? { title } : {}) }] },
        };
      },
    },
    export: {
      async answer(parts, params, chat, signal) {
        const { files } = JSON.parse(parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("")) as { files: Written[] };
        const { paths, bytes } = await copy(chat, files, String(params.format), signal);
        const [rel] = paths;
        const one = paths.length === 1;
        const text = one
          ? `Exported, and copied into your own files as ${rel} (${sizeOf(bytes)}), where the person sees it in the chat.`
          : `Exported as ${paths.length} files, copied into your own files (${sizeOf(bytes)} in all), where the person sees them in the chat: ${paths.join(", ")}. The export itself is ${rel}; the others are what it refers to, beside it.`;
        return {
          content: [{ type: "text", text }],
          details: { files: one ? [{ path: rel, title: path.posix.basename(files[0].path) }] : paths.map((p) => ({ path: p })) },
        };
      },
    },
  };
}
