import { msg, portal } from "../portal";

type Phase = "missing" | "installing" | "removing" | "ready" | "outdated" | "failed";

/** How draum stands, as the server half says (server/routes.ts `DraumView`). */
export interface DraumState {
  phase: Phase;
  installed?: { from: string; at: string; versions: Record<string, string> };
  wanted: string;
  error?: string;
  log: string[];
  folder: string;
  command: string;
  executor: string;
  /** skap's runtime, which draum runs with. */
  skap: Phase;
}

const call = <T>(path: string, init?: RequestInit): Promise<T> => portal.api.json<T>(portal.api.url(path), init);

export const api = {
  state: () => call<DraumState>("/state"),
  install: () => call<DraumState>("/install", { method: "POST" }),
  remove: () => call<DraumState>("/remove", { method: "POST" }),
};

/** The server half's own sentences, which the page shows in its language (de.ts). What a command printed is shown as it is. */
export const SAID = [msg("Only the portal's primary person installs or removes draum."), msg("Only the portal's own pages may change this.")];
