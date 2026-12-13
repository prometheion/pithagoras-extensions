/**
 * @pithagoras/nerve's settings as they stand to be kept and read: one center per portal, held in this extension's own
 * data folder (dataDir()/settings.json), with the tokens the setup made (the owner token for the center's pages, the
 * harness token for its MCP endpoint) and the addresses the portal reaches it at.
 *
 * Where the data folder stands is as the portal knows it for this extension (dataDir); PITHAGORAS_NERVE_DATA_DIR says
 * elsewhere, for a test or an embedder. Reads are merged over the defaults field by field: a file that is missing,
 * unreadable or not one this module wrote yields what stands of itself, silently.
 */
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "./host";

/** What this portal's Nerve center is, as the person set it and as the setup found it. */
export interface NerveSettings {
  /** The center name shown to nodes and in its web UI. */
  name: string;
  /** The machine architecture the center binary is taken for. */
  arch: "x86_64" | "aarch64";
  /** Where nodes reach the center, as it goes into pairing links; unset takes https://<host name>:7443. */
  publicUrl?: string;
  /** Where the browser opens the center's web UI; unset derives it from the center's own address. */
  dashboardUrl?: string;
  /** The owner token the center made at its first start: it logs in to the center's pages and API. Set only, never answered back. */
  ownerToken?: string;
  /** The harness token for the center's MCP endpoint, made at setup. Set only, never answered back. */
  harnessToken?: string;
  /** Where the portal reaches the center's MCP endpoint (its loopback, plain http). */
  mcpUrl?: string;
  /** Where the portal reaches the center's web UI API. */
  uiUrl?: string;
  /** Whether every call of the center's `execute` tool is put to the person before it runs (opt-in: off unless set). */
  approveExecute?: boolean;
  /** The Nerve release's tag the center is taken from: a tag ("v0.0.8", "pre3-v0.1.0"), or unset for the newest release. */
  version?: string;
  /** Whether the person stopped the center: it stays stopped across the portal's starts until it is started again. */
  stopped?: boolean;
  /** The tag the center was last taken at (a release or pre-release read from the releases, or a pin): where the releases cannot be read, the center is taken at this one instead. The setup's alone. */
  resolvedTag?: string;
  /** Whether the stop of the half switched the MCP entry off (`enabled: false`): only those it switched off are switched on again by the next start. The stop's and the setup's alone, never a page's save. */
  stopOff?: boolean;
}

const FILE = "settings.json";

export function settingsRoot(): string {
  return process.env.PITHAGORAS_NERVE_DATA_DIR?.trim() || dataDir();
}

function file(): string {
  return path.join(settingsRoot(), FILE);
}

/** What stands of itself where nothing was saved yet: a center named after the portal, for this machine's architecture. */
export function defaults(): NerveSettings {
  return {
    name: "pithagoras",
    arch: process.arch === "arm64" ? "aarch64" : "x86_64",
  };
}

export function load(): NerveSettings {
  const base = defaults();
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, unknown>;
    if (typeof raw.name === "string" && raw.name.trim() !== "") base.name = raw.name.trim();
    if (raw.arch === "x86_64" || raw.arch === "aarch64") base.arch = raw.arch;
    for (const key of ["publicUrl", "dashboardUrl", "ownerToken", "harnessToken", "mcpUrl", "uiUrl", "resolvedTag"] as const)
      if (typeof raw[key] === "string" && (raw[key] as string).trim() !== "") base[key] = (raw[key] as string).trim();
    if (typeof raw.approveExecute === "boolean") base.approveExecute = raw.approveExecute;
    if (typeof raw.stopped === "boolean") base.stopped = raw.stopped;
    if (typeof raw.version === "string" && raw.version.trim() !== "") base.version = raw.version.trim();
    if (typeof raw.stopOff === "boolean") base.stopOff = raw.stopOff;
  } catch {
    /* missing, unreadable or not ours: the defaults stand */
  }
  return base;
}

/** What the settings page may change: the name, the addresses, the architecture. The tokens are the setup's alone. */
export function save(given: Partial<NerveSettings>): NerveSettings {
  const next = load();
  if (typeof given.name === "string" && given.name.trim() !== "") next.name = given.name.trim();
  if (given.arch === "x86_64" || given.arch === "aarch64") next.arch = given.arch;
  for (const key of ["publicUrl", "dashboardUrl"] as const) {
    if (typeof given[key] === "string") {
      const value = (given[key] as string).trim();
      if (value === "") delete next[key];
      else next[key] = value;
    }
  }
  if (typeof given.approveExecute === "boolean") next.approveExecute = given.approveExecute;
  if (typeof given.stopped === "boolean") next.stopped = given.stopped;
  // A resolved tag is not taken from a save: it is the setup's alone, as the tokens are.
  if (typeof given.version === "string") {
    const value = given.version.trim();
    if (value === "") delete next.version;
    else next.version = value;
  }
  write(file(), next);
  return next;
}

/** What the setup writes once the center stands: its tokens and the addresses the portal reaches it at. */
export function saveSetup(found: Partial<Pick<NerveSettings, "ownerToken" | "harnessToken" | "mcpUrl" | "uiUrl" | "resolvedTag">>): NerveSettings {
  const next = load();
  Object.assign(next, found);
  write(file(), next);
  return next;
}

/**
 * Whether the stop of the half switched the MCP entry off: recorded before the switch-off is written, dropped when
 * the next start switches the entry on again. Never taken from a page's save: `save` names its keys, and this is
 * the stop's and the setup's alone.
 */
export function setStopOff(off: boolean): void {
  const next = load();
  if (off) next.stopOff = true;
  else delete next.stopOff;
  write(file(), next);
}

/**
 * The settings written for this machine's user alone: the folder 0700, the file through a temporary one with 0600,
 * narrowed and moved into place (the mode of a file that stands is not changed by a write). The file holds the owner
 * token, which runs everything on every paired node, and the harness token: neither is anyone else's to read.
 */
function write(dest: string, next: NerveSettings): void {
  const dir = path.dirname(dest);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(dest)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  // Where the temporary name stood before (a crashed run), it is narrowed anyway.
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, dest);
}

/** What the settings page is shown: everything but the tokens -- whether they are set, and nothing of them. */
export function view(s: NerveSettings): Record<string, unknown> {
  return {
    name: s.name,
    arch: s.arch,
    publicUrl: s.publicUrl ?? "",
    dashboardUrl: s.dashboardUrl ?? "",
    ownerTokenSet: s.ownerToken !== undefined,
    harnessTokenSet: s.harnessToken !== undefined,
    mcpUrl: s.mcpUrl ?? "",
    uiUrl: s.uiUrl ?? "",
    approveExecute: s.approveExecute === true,
    version: s.version ?? "",
  };
}
