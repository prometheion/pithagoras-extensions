import http from "node:http";
import type { Readable } from "node:stream";
import type { Reach } from "./docker-api";
import { NotAnswering } from "./mcp";

/**
 * A request of the portal's own to an app's server, beside its MCP: the bytes of a file, as they are, that a tool's
 * call carries between the chat's folder and the server (Godot's import_file and export_file, Blender's export), never
 * through the model as base64.
 */

/** Where the portal reaches the server, and its token. */
export interface AppServer {
  address: () => Promise<Reach>;
  token: () => string;
}

/** A size as people read it: 512 bytes, 48.2 KB, 1.4 MB. */
export function sizeOf(n: number): string {
  if (n < 1024) return `${n} bytes`;
  const [value, unit] = n < 1024 ** 2 ? [n / 1024, "KB"] : [n / 1024 ** 2, "MB"];
  return `${value.toFixed(1)} ${unit}`;
}

/** The errors of a request that never reached the server: nothing listens, or there is no way to it. */
const UNREACHED = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * One request to the server, with its token, and with `body` (a file's bytes, `length` of them, from `stream`) where
 * there is one: the answer's status and body, at most `max` bytes of it. A server that cannot be reached is
 * NotAnswering.
 */
export async function ask(server: AppServer, method: string, where: string, body: { stream?: Readable; length: number } | undefined, max: number, signal?: AbortSignal): Promise<{ status: number; data: Buffer }> {
  let at: Reach;
  try {
    at = await server.address();
  } catch (e) {
    body?.stream?.destroy();
    throw new NotAnswering(`The server cannot be reached: ${(e as Error).message}`);
  }
  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = { authorization: `Bearer ${server.token()}` };
    if (body) Object.assign(headers, { "content-type": "application/octet-stream", "content-length": body.length });
    const request = http.request({ host: at.host, port: at.port, path: where, method, headers, signal }, (answer) => {
      const chunks: Buffer[] = [];
      let got = 0;
      answer.on("data", (chunk: Buffer) => {
        got += chunk.length;
        if (got > max) return void request.destroy(new Error(`the server sent more than ${sizeOf(max)}`));
        chunks.push(chunk);
      });
      answer.on("end", () => resolve({ status: answer.statusCode ?? 0, data: Buffer.concat(chunks) }));
      answer.on("error", reject);
    });
    request.on("error", (e: NodeJS.ErrnoException) => {
      body?.stream?.destroy();
      reject(UNREACHED.has(e.code ?? "") ? new NotAnswering(`Nothing answers at ${at.host}:${at.port}: ${e.message}`) : e);
    });
    if (!body?.stream) return void request.end();
    body.stream.on("error", (e) => request.destroy(e));
    body.stream.pipe(request);
  });
}

/** What the server said went wrong, from its JSON answer ({"error": ...}), or its status. */
export function failure(answer: { status: number; data: Buffer }): string {
  try {
    return (JSON.parse(answer.data.toString("utf8")) as { error?: string }).error ?? `the server answered ${answer.status}`;
  } catch {
    return `the server answered ${answer.status}`;
  }
}
