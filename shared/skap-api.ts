import type { InstallState } from "./installer";

/**
 * What skap's server half gives the extensions that build on it (`portal.provide`, `extensions.use("@pithagoras/skap")`):
 * its runtime, the headless Chromium and the libraries and fonts it needs, which a tool built on skap (draum) runs with.
 */
export interface SkapApi {
  /** How skap's runtime stands. */
  state(): InstallState;
  /** Whether the agents can use it now. */
  usable(): boolean;
  /** Installs it, or waits for the install under way; rejects with why it failed. */
  install(): Promise<void>;
  /** What a process needs in its environment to run the headless shell: where the browser is, its libraries, its fonts. */
  env(): Record<string, string>;
  /** Installs the headless shell `playwrightCore` (a playwright-core folder) asks for, beside skap's; nothing when it is there. */
  browserFor(playwrightCore: string, options: { line(text: string): void; signal: AbortSignal }): Promise<void>;
  /** Hears each change of the runtime's phase; the answer stops hearing. */
  on(listener: () => void): () => void;
}
