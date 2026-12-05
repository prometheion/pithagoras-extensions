import path from "node:path";
import type { Chat } from "@pithagoras/extension-api/server";

/**
 * Paths in a chat's folder, as a tool's call names them: what Blender's and Godot's calls read there and write there as
 * the chat's agent, through `portal.files`.
 */

/**
 * Where `given` is in the chat's folder `base` (`portal.chats.folder`), relative to it: a path relative to the folder,
 * or absolute inside it, as it really is or as the chat names it (`workspace`, which can reach it through a link); ""
 * for the folder itself. Nothing for a path outside it.
 */
export function inChatFolder(chat: Chat, base: string, given: string): string | undefined {
  const below = (root: string, at: string) => {
    const rel = path.relative(root, at);
    return rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel) ? rel : undefined;
  };
  return below(base, path.resolve(base, given)) ?? below(path.resolve(chat.workspace), path.resolve(chat.workspace, given));
}

/** The code of a refusal of `portal.files` (see FileRefusal), or nothing for another error. */
export const refusal = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
