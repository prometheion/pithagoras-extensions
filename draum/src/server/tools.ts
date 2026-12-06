import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { agentFolder, binDir, npmInstall, openFolder, putCommand, removeCommand, run, versionAt, writeLauncher, type RunOptions } from "../../../shared/agent-files";
import { Installer, type InstallState, type Step } from "../../../shared/installer";
import type { SkapApi } from "../../../shared/skap-api";
import { addPortalPart } from "./skill";

/**
 * draum, installed by the portal for every agent: the draum CLI in a folder every agent reads and runs
 * (shared/agent-files.ts), run with skap's runtime (the headless shell, its libraries and fonts, which skap's half
 * installs and gives through SkapApi), with `draum` on PATH and draum's own skill.
 *
 * The folder, `<data>/agent-files/%40pithagoras%2Fdraum`:
 *
 *   tools/      npm's install of draum, as it is published, with the skap it is built on
 *   bin/draum   draum, with skap's runtime in its environment
 *   skills/     draum's skill (skills/draum/SKILL.md and references/)
 *   installed.json
 */

export const COMMAND = "draum";
const PKG = "@pithagoras/draum";

export interface DraumOptions {
  dataDir: string;
  /** What is installed: an npm spec, `draum@<version>` or a tarball. */
  wanted: string;
  skap: SkapApi;
  log(text: string): void;
  exec?: (argv: string[], options?: RunOptions) => Promise<void>;
  node?: string;
  env?: NodeJS.ProcessEnv;
}

export class DraumTools {
  readonly folder: string;
  readonly tools: string;
  readonly launcher: string;
  readonly skills: string;
  readonly command: string;
  private readonly bin: string;
  private readonly staging: string;
  private readonly installer: Installer;
  private readonly exec: (argv: string[], options?: RunOptions) => Promise<void>;
  private readonly node: string;
  private readonly processEnv: NodeJS.ProcessEnv;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: DraumOptions) {
    this.folder = agentFolder(options.dataDir);
    this.tools = path.join(this.folder, "tools");
    this.launcher = path.join(this.folder, "bin", COMMAND);
    this.skills = path.join(this.folder, "skills");
    this.processEnv = options.env ?? process.env;
    this.bin = binDir(options.dataDir, this.processEnv);
    this.command = path.join(this.bin, COMMAND);
    this.staging = path.join(options.dataDir, "staging");
    this.exec = options.exec ?? run;
    this.node = options.node ?? process.execPath;
    this.installer = new Installer({
      folder: this.folder,
      wanted: options.wanted,
      install: (step) => this.steps(step),
      removed: () => {
        removeCommand({ bin: this.bin, name: COMMAND, pkg: PKG });
        rmSync(this.staging, { recursive: true, force: true });
      },
      changed: () => this.told(),
      log: options.log,
    });
  }

  state(): InstallState {
    return this.installer.state();
  }

  /** Whether the agents can use it now: installed, and skap's runtime with it. */
  usable(): boolean {
    return this.installer.usable() && this.options.skap.usable();
  }

  /** Installs it, or waits for the install under way; rejects with why it failed. */
  async install(): Promise<void> {
    await this.installer.install();
    const { phase, error } = this.installer.state();
    if (phase !== "ready") throw new Error(error ?? "draum was not installed");
  }

  remove(): Promise<void> {
    return this.installer.remove();
  }

  stop(): void {
    this.installer.stop();
  }

  /** Hears each change of draum's phase, and of skap's runtime's: either changes whether it is usable. */
  on(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** skap's runtime changed: those that hear draum are told. */
  told(): void {
    for (const listener of this.listeners) listener();
  }

  private async steps(step: Step): Promise<Record<string, string>> {
    const { line, signal } = step;
    const ran = { line, signal };
    if (!this.options.skap.usable()) {
      line("Installing skap's runtime first (Settings → skap shows it)…");
      await this.options.skap.install();
    }
    rmSync(this.staging, { recursive: true, force: true });
    mkdirSync(this.staging, { recursive: true, mode: 0o700 });
    openFolder(this.folder, path.dirname(this.folder));

    line(`Installing ${this.options.wanted}…`);
    await npmInstall([this.options.wanted], this.tools, path.join(this.staging, "npm"), { ...ran, env: this.processEnv }, this.exec);
    const draum = path.join(this.tools, "node_modules", "draum");
    const core = path.join(this.tools, "node_modules", "playwright-core");
    const versions: Record<string, string> = { draum: need(versionAt(draum), "draum"), skap: need(versionAt(path.join(this.tools, "node_modules", "skap")), "skap"), playwright: need(versionAt(core), "playwright-core") };
    // Its Playwright may ask for another revision of the shell than skap's: that one goes beside skap's.
    line(`Making sure Chromium's headless shell for Playwright ${versions.playwright} is there…`);
    await this.options.skap.browserFor(core, step);

    writeLauncher(this.launcher, this.options.skap.env(), [this.node, path.join(draum, "bin", "draum.js")]);
    const skill = path.join(this.skills, "draum");
    await this.exec([this.launcher, "skill", "--install", "--dir", skill], { ...ran, env: { ...this.processEnv, HOME: path.join(this.staging, "home") } });
    addPortalPart(path.join(skill, "SKILL.md"));
    await this.exec(["chmod", "-R", "a+rX", this.folder], ran);

    line("Checking that draum runs a game…");
    const game = path.join(this.staging, "check", "game");
    const env = { ...this.processEnv, HOME: path.join(this.staging, "home"), DRAUM_NO_WARM: "1" };
    await this.exec([this.launcher, "init", game], { ...ran, env });
    await this.exec([this.launcher, "check", game], { ...ran, cwd: game, env });

    putCommand({ bin: this.bin, name: COMMAND, target: this.launcher, pkg: PKG, notReady: "draum is not ready: install it in the portal, in Settings → draum." });
    rmSync(this.staging, { recursive: true, force: true });
    return versions;
  }
}

function need(version: string | undefined, what: string): string {
  if (!version) throw new Error(`npm installed no ${what}`);
  return version;
}
