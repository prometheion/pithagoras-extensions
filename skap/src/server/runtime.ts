import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { agentFolder, binDir, npmInstall, openFolder, putCommand, removeCommand, run, versionAt, writeLauncher, writeWhole, type RunOptions } from "../../../shared/agent-files";
import { Installer, type InstallState, type Step } from "../../../shared/installer";
import type { SkapApi } from "../../../shared/skap-api";
import { chromiumPackages, FONT_PACKAGES, fontsConf, multiarch, osRelease, platformKey } from "./libs";
import { skillText } from "./skill";

/**
 * skap's runtime: the skap CLI, Chromium's headless shell, and the libraries and fonts the shell needs, installed by
 * the portal into a folder every agent reads and runs (shared/agent-files.ts), with `skap` on PATH and the skill each
 * chat's agent is given. What draum builds on (SkapApi).
 *
 * The folder, `<data>/agent-files/%40pithagoras%2Fskap`:
 *
 *   tools/      npm's install of skap, as it is published (no devDependencies, no install scripts)
 *   browsers/   the headless shell, where Playwright puts it (PLAYWRIGHT_BROWSERS_PATH)
 *   system/     the Debian packages the shell needs, unpacked; fonts.conf
 *   bin/skap    skap, with what the shell needs in its environment
 *   skills/     the skill (skills/skap/SKILL.md)
 *   installed.json
 *
 * Installed as the portal's user, which in the image is root: apt downloads with lists and a cache of the extension's
 * own (`<dataDir>/staging`), and the system's own packages are left as they are.
 */

export const COMMAND = "skap";
const PKG = "@pithagoras/skap";

export interface RuntimeOptions {
  /** The extension's own folder (`portal.dataDir()`). */
  dataDir: string;
  /** What is installed: an npm spec, `skap@<version>` or a tarball. */
  wanted: string;
  log(text: string): void;
  /** How a command is run: `run`, or a test's. */
  exec?: (argv: string[], options?: RunOptions) => Promise<void>;
  /** The node the tools run with: the portal's own. */
  node?: string;
  /** /etc/os-release. */
  osReleaseFile?: string;
  /** The processor, as Node names it. */
  arch?: string;
  env?: NodeJS.ProcessEnv;
}

export class SkapRuntime implements SkapApi {
  readonly folder: string;
  readonly tools: string;
  readonly browsers: string;
  readonly system: string;
  readonly launcher: string;
  readonly skills: string;
  /** Where `skap` is on PATH. */
  readonly command: string;
  private readonly bin: string;
  private readonly staging: string;
  private readonly installer: Installer;
  private readonly listeners = new Set<() => void>();
  private readonly exec: (argv: string[], options?: RunOptions) => Promise<void>;
  private readonly node: string;
  private readonly processEnv: NodeJS.ProcessEnv;

  constructor(private readonly options: RuntimeOptions) {
    this.folder = agentFolder(options.dataDir);
    this.tools = path.join(this.folder, "tools");
    this.browsers = path.join(this.folder, "browsers");
    this.system = path.join(this.folder, "system");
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
      changed: () => {
        for (const listener of this.listeners) listener();
      },
      log: options.log,
    });
  }

  state(): InstallState {
    return this.installer.state();
  }

  usable(): boolean {
    return this.installer.usable();
  }

  async install(): Promise<void> {
    await this.installer.install();
    const { phase, error } = this.installer.state();
    if (phase !== "ready") throw new Error(error ?? "skap's runtime was not installed");
  }

  remove(): Promise<void> {
    return this.installer.remove();
  }

  stop(): void {
    this.installer.stop();
  }

  on(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  env(): Record<string, string> {
    const triplet = multiarch(this.options.arch);
    return {
      PLAYWRIGHT_BROWSERS_PATH: this.browsers,
      LD_LIBRARY_PATH: [path.join(this.system, "root/usr/lib", triplet), path.join(this.system, "root/lib", triplet)].join(":"),
      FONTCONFIG_FILE: path.join(this.system, "fonts.conf"),
    };
  }

  browserFor(playwrightCore: string, step: { line(text: string): void; signal: AbortSignal }): Promise<void> {
    return this.exec([this.node, path.join(playwrightCore, "cli.js"), "install", "--only-shell", "chromium"], {
      env: { ...this.processEnv, PLAYWRIGHT_BROWSERS_PATH: this.browsers },
      line: step.line,
      signal: step.signal,
    });
  }

  private async steps(step: Step): Promise<Record<string, string>> {
    const { line, signal } = step;
    const ran = { line, signal };
    rmSync(this.staging, { recursive: true, force: true });
    mkdirSync(this.staging, { recursive: true, mode: 0o700 });
    openFolder(this.folder, path.dirname(this.folder));

    line(`Installing ${this.options.wanted}…`);
    await npmInstall([this.options.wanted], this.tools, path.join(this.staging, "npm"), { ...ran, env: this.processEnv }, this.exec);
    const skap = path.join(this.tools, "node_modules", "skap");
    const core = path.join(this.tools, "node_modules", "playwright-core");
    const versions: Record<string, string> = { skap: need(versionAt(skap), "skap"), playwright: need(versionAt(core), "playwright-core") };

    line(`Downloading Chromium's headless shell for Playwright ${versions.playwright}…`);
    await this.browserFor(core, step);
    versions.chromium = shellRevision(core);

    const os = osRelease(readFileSync(this.options.osReleaseFile ?? "/etc/os-release", "utf8"));
    versions.system = os.pretty;
    const packages = [...chromiumPackages(readFileSync(path.join(core, "lib", "coreBundle.js"), "utf8"), platformKey(os)), ...FONT_PACKAGES];
    line(`Downloading the libraries and fonts the shell needs on ${os.pretty} (${packages.length} packages and what they need)…`);
    const lists = path.join(this.staging, "apt", "lists");
    const cache = path.join(this.staging, "apt", "cache");
    const archives = path.join(cache, "archives");
    mkdirSync(path.join(lists, "partial"), { recursive: true });
    mkdirSync(path.join(archives, "partial"), { recursive: true });
    // Its own lists and cache, against the system's record of what is installed: only what is missing is downloaded,
    // and the system's apt is left as it was.
    const apt = ["-o", `Dir::State::Lists=${lists}`, "-o", `Dir::Cache=${cache}`, "-o", "Dir::State::status=/var/lib/dpkg/status", "-o", "APT::Sandbox::User=root"];
    await this.exec(["apt-get", "update", ...apt], ran);
    await this.exec(["apt-get", "install", "--download-only", "--yes", "--no-install-recommends", ...apt, ...packages], ran);
    const debs = readdirSync(archives).filter((name) => name.endsWith(".deb"));
    const root = path.join(this.system, "root");
    mkdirSync(root, { recursive: true });
    for (const deb of debs) await this.exec(["dpkg-deb", "-x", path.join(archives, deb), root], ran);
    line(`Unpacked ${debs.length} packages.`);
    versions.packages = String(debs.length);
    writeWhole(path.join(this.system, "fonts.conf"), fontsConf(root), 0o644);

    writeLauncher(this.launcher, this.env(), [this.node, path.join(skap, "bin", "skap.js")]);
    const skill = path.join(this.skills, "skap", "SKILL.md");
    mkdirSync(path.dirname(skill), { recursive: true });
    writeWhole(skill, skillText(readFileSync(path.join(skap, "templates", "AGENTS.md"), "utf8"), versions.skap), 0o644);
    // Every agent reads and runs it, whatever the modes in the packages were.
    await this.exec(["chmod", "-R", "a+rX", this.folder], ran);

    line("Checking that skap renders…");
    const check = path.join(this.staging, "check");
    mkdirSync(check, { recursive: true });
    const asset = path.join(check, "crate.asset.js");
    const env = { ...this.processEnv, HOME: path.join(this.staging, "home"), SKAP_NO_WARM: "1" };
    await this.exec([this.launcher, "init", asset], { ...ran, cwd: check, env });
    await this.exec([this.launcher, "check", asset], { ...ran, cwd: check, env });

    putCommand({ bin: this.bin, name: COMMAND, target: this.launcher, pkg: PKG, notReady: "skap is not ready: install it in the portal, in Settings → skap." });
    rmSync(this.staging, { recursive: true, force: true });
    return versions;
  }
}

function need(version: string | undefined, what: string): string {
  if (!version) throw new Error(`npm installed no ${what}`);
  return version;
}

/** The revision of the headless shell a playwright-core asks for (its browsers.json). */
export function shellRevision(playwrightCore: string): string {
  const browsers = JSON.parse(readFileSync(path.join(playwrightCore, "browsers.json"), "utf8")).browsers as { name: string; revision: string }[];
  return need(browsers.find((b) => b.name === "chromium-headless-shell")?.revision, "chromium-headless-shell revision");
}
