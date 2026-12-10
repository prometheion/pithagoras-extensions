/**
 * What the browser half asks of its server half: the routes under the address the portal gives the package
 * (portal.api.url, mounted by the portal at /api/x/@pithagoras/nerve, session-gated there). A request made while the
 * server half is not running is refused as one the server refused is.
 */
import { portal } from "../portal";

/** What GET /status says of where things stand: the container, the center, the nodes, the audit, the setup's state. */
export interface NerveStatus {
  setup: boolean;
  container: string; // absent | running | stopped | created | ... Docker's word for it
  task?: string; // what the setup is doing on the person's behalf right now
  error?: string; // what the last of those said when it failed
  settings: Record<string, unknown>;
  dashboardUrl: string;
  mcp: { registered: boolean; on: boolean; url?: string };
  center?: { name: string; url: string; pin: string; mcp: { mode: string; url?: string } };
  centerError?: string; // the center stands but did not answer: what it said, so a broken login is not a quiet empty panel
  nodes: NerveNode[];
  sessions: { id: string; nodes?: string[] }[];
  alerts: unknown[];
  audit: AuditEntry[];
}

/** One node as the center's overview says of it. */
export interface NerveNode {
  id: string;
  name: string;
  platform: string;
  arch: string;
  online: boolean;
  disabled?: boolean;
  used_by?: string[];
  [key: string]: unknown;
}

/** One decision of the center's audit, newest first: what ran where, and whether it was allowed. */
export interface AuditEntry {
  ts?: number;
  cap?: string;
  action?: string;
  target?: string;
  decision?: string;
  code?: string;
  node?: string;
  node_id?: string;
  by?: string;
  [key: string]: unknown;
}

/** A pairing code as POST /pair answers it: the code, the link its Nerve app opens, the pin, when it ends. */
export interface Pairing {
  code: string;
  link: string;
  pin: string;
  center: string;
  expires_ms: number;
}

/** One of the Nerve releases, as the settings page's dropdown shows it: GET /versions. */
export interface ReleaseInfo {
  tag: string;
  prerelease: boolean;
  publishedAt?: string;
}

/** Whether a pairing code has been taken: POST /pair/status, the code in the body — a change, as the primary person's alone, and the code never in a log as a query string would put it. */
export interface PairStatus {
  open: boolean;
  node?: { id: string; name: string; platform: string } | null;
}

const call = async <T>(path: string, init?: RequestInit): Promise<T> => portal.api.json<T>(portal.api.url(path), init);

export const api = {
  status: (): Promise<NerveStatus> => call("/status"),
  settings: (): Promise<Record<string, unknown>> => call("/settings"),
  saveSettings: (given: Record<string, unknown>): Promise<Record<string, unknown>> =>
    call("/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(given) }),
  setup: (): Promise<{ started: boolean }> => call("/setup", { method: "POST" }),
  start: (): Promise<{ done: string[] }> => call("/start", { method: "POST" }),
  stop: (): Promise<{ stopped: boolean }> => call("/stop", { method: "POST" }),
  remove: (): Promise<{ removed: boolean }> => call("/remove", { method: "POST" }),
  pair: (): Promise<Pairing> => call("/pair", { method: "POST" }),
  pairStatus: (code: string): Promise<PairStatus> =>
    call("/pair/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }),
  versions: (): Promise<{ versions: ReleaseInfo[] }> => call("/versions"),
};

/** What a refused request said, in words a person can act on. */
export function sayError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^\d+\s*/, "");
}
