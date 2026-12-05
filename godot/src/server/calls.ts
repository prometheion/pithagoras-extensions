import { closeSync, createReadStream } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import type { Chat, OpenedFile, ServerPortal } from "@pithagoras/extension-api/server";
import { inChatFolder, refusal } from "../../../shared/chat-folder";
import type { CallHooks, Part } from "../../../shared/relay";
import { ask, failure, sizeOf, type AppServer } from "../../../shared/server-request";

/**
 * What the extension does around a call of Godot's tools, in the chat it is made in (shared/relay.ts, `calls`): the
 * files that go between the chat's folder and the open project, as they are, never through the model as base64.
 *
 * `import_file`: the file `path` names is read here, in the portal, as the chat's agent (`likeParent` for that chat:
 * what the sandbox closes to the agent is refused, as is anything outside the chat's folder), after the guard has
 * looked at the call as the model made it, with `path` as the file it reads: the name by which the guard keeps a place
 * secrets are kept from somebody who is not the primary user, and holds a read of one after a suspected prompt
 * injection. Its bytes are streamed to the server (`POST /api/files/stage`), which keeps them under an id of its own;
 * the call then names that id (`staged`) and the file's name, and the server puts the file into the project and has the
 * editor import it. The container never mounts the agent's files, and reads none of them.
 *
 * `export_file`: the server says which file of the project and how large it is; its bytes are fetched here
 * (`GET /api/files/download`) and written into the chat's folder where `path` says, as the chat's agent may write
 * there: each folder made with the agent's rights and held to them, the file made beside what is there, never over it
 * (a name that is taken gets a number). The call names it in its `details.files`, so the chat shows it under the call.
 *
 * Both carry at most MAX_FILE, as the server does. An import is streamed from the file as it was opened; an export is
 * held in memory once, as `files.create` takes it whole.
 */

/** The largest file import_file and export_file carry: the server's own limit (server.py, MAX_IMPORT). */
export const MAX_FILE = 256 * 1024 ** 2;

export function godotCalls(portal: ServerPortal, server: AppServer): Record<string, CallHooks> {
  /** What the chat's agent may use, as the portal holds `files` to it for that chat. */
  const use = (chat: Chat) => ({ likeParent: true, chats: [chat.id] });

  /** The file `given` names, opened as the chat's agent would open it: its name, and the file. */
  function open(chat: Chat, given: string): { name: string; opened: OpenedFile } {
    const base = portal.chats.folder(chat.id);
    const rel = inChatFolder(chat, base, given);
    if (!rel) throw new Error(`${given} is not in this chat's folder: only a file there can be imported. Save it there first.`);
    let opened: OpenedFile;
    try {
      opened = portal.files.open(base, rel, use(chat));
    } catch (e) {
      if (refusal(e) === "missing") throw new Error(`There is no file ${given} in this chat's folder.`);
      if (refusal(e) === "invalid") throw new Error(`${given} is not a file this chat's agent may read.`);
      throw new Error(`${given} could not be read: ${(e as Error).message}`);
    }
    if (opened.size > MAX_FILE) {
      closeSync(opened.fd);
      throw new Error(`${given} is ${opened.size} bytes, over the ${MAX_FILE} bytes (256 MB) import_file takes.`);
    }
    return { name: path.basename(rel), opened };
  }

  /** Sends the opened file's bytes to the server, as they are: the id it keeps them under. */
  async function stage(opened: OpenedFile, signal?: AbortSignal): Promise<string> {
    // The bytes it had as it was opened, read from what was opened (which the stream closes); an empty file has none.
    let stream: Readable | undefined;
    if (opened.size) stream = createReadStream("", { fd: opened.fd, start: 0, end: opened.size - 1 });
    else closeSync(opened.fd);
    const answer = await ask(server, "POST", "/api/files/stage", { stream, length: opened.size }, 64 * 1024, signal);
    if (answer.status !== 200) throw new Error(`The file could not be sent to Godot: ${failure(answer)}`);
    return (JSON.parse(answer.data.toString("utf8")) as { staged: string }).staged;
  }

  /**
   * The folder `given` names in the chat's folder for a file of the project called `own`, and the name the file gets:
   * by default the file's own name in the chat's folder; into a folder for a path that ends in / or names one that is
   * there; else the path's own name in its folder. Nothing outside the chat's folder.
   */
  function destination(chat: Chat, given: string | undefined, own: string): { folder: string; name: string } {
    const base = portal.chats.folder(chat.id);
    const rel = inChatFolder(chat, base, given ?? "");
    if (rel === undefined) throw new Error(`${given} is not in this chat's folder: a file is saved only there.`);
    if (!given || /[/\\]$/.test(given) || isFolder(base, rel, chat)) return { folder: rel, name: own };
    const folder = path.dirname(rel);
    return { folder: folder === "." ? "" : folder, name: path.basename(rel) };
  }

  /** Whether `rel` is a folder the chat's agent may use. */
  function isFolder(base: string, rel: string, chat: Chat): boolean {
    try {
      portal.files.identity(base, rel, use(chat));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Writes `bytes` into the chat's folder as `name` in `folder`, each folder of it made as the chat's agent may make it,
   * and the last held to what the agent may use (a folder closed to it, which it could have renamed onto the name, is
   * refused, and nothing is written in it); a name that is taken gets a number. Its path, from the chat's folder.
   */
  function keep(chat: Chat, folder: string, name: string, bytes: Buffer): string {
    const base = portal.chats.folder(chat.id);
    let at = "";
    for (const part of folder ? folder.split(path.sep) : []) {
      try {
        portal.files.makeFolder(base, at, part, use(chat));
      } catch (e) {
        if (refusal(e) !== "exists") throw e;
      }
      at = at ? path.join(at, part) : part;
    }
    portal.files.identity(base, folder, use(chat));
    return portal.files.create(base, folder, name, bytes);
  }

  /** The text of the server's answer, as JSON. */
  const said = <T>(parts: Part[]): T => JSON.parse(parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("")) as T;

  return {
    import_file: {
      async arguments(params, chat, signal) {
        const { path: given, ...rest } = params;
        const { name, opened } = open(chat, String(given));
        return { ...rest, staged: await stage(opened, signal), name };
      },
    },
    export_file: {
      arguments(params, chat) {
        // Where it goes is the chat's, and is checked before the server is asked; the server is told only which file.
        const { path: given, ...rest } = params;
        if (given !== undefined && inChatFolder(chat, portal.chats.folder(chat.id), String(given)) === undefined) {
          throw new Error(`${given} is not in this chat's folder: a file is saved only there.`);
        }
        return rest;
      },
      async answer(parts, params, chat, signal) {
        const file = said<{ path: string; bytes: number }>(parts);
        const answer = await ask(server, "GET", `/api/files/download?path=${encodeURIComponent(file.path)}`, undefined, MAX_FILE, signal);
        if (answer.status !== 200) throw new Error(`${file.path} could not be fetched from Godot: ${failure(answer)}`);
        const { folder, name } = destination(chat, params.path === undefined ? undefined : String(params.path), file.path.split("/").pop()!);
        let rel: string;
        try {
          rel = keep(chat, folder, name, answer.data);
        } catch (e) {
          throw new Error(`${file.path} could not be saved in this chat's folder: ${(e as Error).message}`);
        }
        return {
          content: [{ type: "text", text: `Saved ${file.path} in your own files as ${rel} (${sizeOf(answer.data.length)}).` }],
          details: { files: [{ path: rel }] },
        };
      },
    },
  };
}
