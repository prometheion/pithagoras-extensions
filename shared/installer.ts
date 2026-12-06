import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { writeWhole } from "./agent-files";

/**
 * How what an extension installs for the agents stands, and the one install of it at a time: skap's runtime (the CLI,
 * its browser and that browser's libraries) and draum's CLI. What is installed is said by `installed.json` in its
 * folder, written last: a folder without it is an install that did not finish, and is made anew by the next.
 */

/**
 * - missing: nothing installed, or an install that did not finish.
 * - installing, removing: under way.
 * - ready: installed from what is wanted now.
 * - outdated: installed, and usable, from something else than is wanted now (the extension was updated).
 * - failed: the last install failed; what was there before it is gone.
 */
export type Phase = "missing" | "installing" | "removing" | "ready" | "outdated" | "failed";

/** What `installed.json` says. */
export interface Installed {
  /** The npm spec it was installed from. */
  from: string;
  /** When, as an ISO time. */
  at: string;
  /** The versions of what it holds, by name (the tool, Playwright, the browser's revision, the system's libraries). */
  versions: Record<string, string>;
}

export interface InstallState {
  phase: Phase;
  installed?: Installed;
  /** What an install now installs: an npm spec. */
  wanted: string;
  /** Why the last install failed. */
  error?: string;
  /** What the last install or removal said, its last lines. */
  log: string[];
  /** The folder the agents read it from. */
  folder: string;
}

/** What an install's steps are given. */
export interface Step {
  line(text: string): void;
  signal: AbortSignal;
}

export interface InstallerOptions {
  folder: string;
  wanted: string;
  /** The steps, into an empty `folder`; what they answer is the versions `installed.json` keeps. */
  install(step: Step): Promise<Record<string, string>>;
  /** After the folder is gone: what else goes with it (the commands on PATH). */
  removed?(): void;
  /** Every change of the phase. */
  changed?(): void;
  log?(text: string): void;
}

/** How many lines of an install's output are kept. */
const KEPT_LINES = 400;

export class Installer {
  private phase: Phase;
  private installed?: Installed;
  private error?: string;
  private lines: string[] = [];
  private running?: Promise<void>;
  private abort?: AbortController;

  constructor(private readonly options: InstallerOptions) {
    this.installed = readInstalled(options.folder);
    this.phase = this.settled();
  }

  /** Whether the agents can use it now: installed, from what is wanted or from before. */
  usable(): boolean {
    return this.phase === "ready" || this.phase === "outdated";
  }

  state(): InstallState {
    return { phase: this.phase, ...(this.installed ? { installed: this.installed } : {}), wanted: this.options.wanted, ...(this.error ? { error: this.error } : {}), log: [...this.lines], folder: this.options.folder };
  }

  /** Installs anew (what is there goes first); the one under way, where there is one. */
  install(): Promise<void> {
    if (this.running) return this.running;
    const abort = new AbortController();
    this.abort = abort;
    this.lines = [];
    this.error = undefined;
    this.set("installing");
    this.running = (async () => {
      try {
        rmSync(this.options.folder, { recursive: true, force: true });
        this.installed = undefined;
        const versions = await this.options.install({ line: (text) => this.say(text), signal: abort.signal });
        const installed: Installed = { from: this.options.wanted, at: new Date().toISOString(), versions };
        writeWhole(path.join(this.options.folder, "installed.json"), `${JSON.stringify(installed, null, 2)}\n`, 0o644);
        this.installed = installed;
        this.say("Installed.");
        this.set("ready");
      } catch (e) {
        this.error = (e as Error).message;
        this.say(this.error);
        this.options.log?.(`the install failed: ${this.error}`);
        this.set("failed");
      } finally {
        this.running = undefined;
        this.abort = undefined;
      }
    })();
    return this.running;
  }

  /** Removes it, once an install under way has been stopped. */
  async remove(): Promise<void> {
    this.abort?.abort();
    await this.running;
    this.set("removing");
    try {
      rmSync(this.options.folder, { recursive: true, force: true });
      this.options.removed?.();
      this.installed = undefined;
      this.error = undefined;
      this.lines = ["Removed."];
    } finally {
      this.set(this.settled());
    }
  }

  /** Stops an install under way: the half is stopping. */
  stop(): void {
    this.abort?.abort();
  }

  private settled(): Phase {
    if (!this.installed) return this.error ? "failed" : "missing";
    return this.installed.from === this.options.wanted ? "ready" : "outdated";
  }

  private say(text: string): void {
    this.lines.push(text);
    if (this.lines.length > KEPT_LINES) this.lines.splice(0, this.lines.length - KEPT_LINES);
  }

  private set(phase: Phase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    this.options.changed?.();
  }
}

/** What `installed.json` in `folder` says; nothing where it is not there or cannot be read. */
export function readInstalled(folder: string): Installed | undefined {
  try {
    const kept = JSON.parse(readFileSync(path.join(folder, "installed.json"), "utf8"));
    return typeof kept?.from === "string" && typeof kept?.at === "string" && kept.versions && typeof kept.versions === "object" ? kept : undefined;
  } catch {
    return undefined;
  }
}
