import { msg, portal } from "../portal";

/** How skap's runtime stands, as the server half says (server/routes.ts `SkapView`). */
export interface SkapState {
  phase: "missing" | "installing" | "removing" | "ready" | "outdated" | "failed";
  installed?: { from: string; at: string; versions: Record<string, string> };
  wanted: string;
  error?: string;
  log: string[];
  folder: string;
  command: string;
  executor: string;
}

const call = <T>(path: string, init?: RequestInit): Promise<T> => portal.api.json<T>(portal.api.url(path), init);

export const api = {
  state: () => call<SkapState>("/state"),
  install: () => call<SkapState>("/install", { method: "POST" }),
  remove: () => call<SkapState>("/remove", { method: "POST" }),
};

/** The server half's own sentences, which the page shows in its language (de.ts). What a command printed is shown as it is. */
export const SAID = [msg("Only the portal's primary person installs or removes skap's runtime."), msg("Only the portal's own pages may change this.")];
