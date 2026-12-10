/**
 * @pithagoras/nerve's server half: the one-click setup of a Nerve center in its own container (Docker for extensions),
 * the pairing of nodes, and what the panel beside the chat asks for -- the center's overview (the nodes, online or
 * not, the sessions, the alerts), the audit (what ran on them) and the state of the setup itself.
 *
 * The center is a static program from the Nerve releases; the container is a small Linux that takes it at its first
 * start and then runs it (see container.ts). The portal reaches it on its own loopback: the MCP endpoint plain http
 * (pi's own MCP entry, with the harness token), the pages TLS with the center's certificate.
 *
 * The routes are this extension's alone, under /api/x/@pithagoras/nerve:
 *
 *   GET  /status        what stands: the container, the center, the nodes, the audit, the setup's state
 *   GET  /settings      the settings as the settings page shows them (never the tokens)
 *   POST /settings      save what the settings page changed (the primary person's alone)
 *   POST /setup         make the center stand: the container, its tokens, the MCP entry (the primary person's alone)
 *   POST /start         start the container
 *   POST /stop          stop the container
 *   POST /remove        remove the container (the state, the volume, stays)
 *   POST /pair          a pairing code for one more machine, with the link its Nerve app opens
 *   POST /pair/status   whether a pairing code has been taken (the code in the body, as a change is: the primary
 *                       person's alone, and the code never stands in a log as it would in a query string)
 *   GET  /versions      the Nerve releases, as the settings page's dropdown shows them
 *   GET  /audit         the center's decisions, newest first
 */
import type { ServerHalf, ServerPortal } from "@pithagoras/extension-api/server";
import { writesFromHere } from "../../shared/proxy";
import { load, save, saveSetup, setStopOff, view, type NerveSettings } from "./config";
import { CenterApi, type CenterNode, type CenterOverview, type CenterSession } from "./center";
import { CONTAINER, VOLUME, TAG, awaitCenter, containerState, dashboardUrl, ensure, mcpAddress, ownerToken, remove, uiAddress } from "./container";
import { docker, personGate, portal, setPortal } from "./host";

/** The MCP entry's name, as the portal's MCP settings know it. */
const MCP_NAME = "nerve";

/** What the panel is told of the setup's doing: one task at a time, and the last error that stood. */
let task: string | undefined;
let lastError: string | undefined;

/** The center's API client, kept while its session stands: a call is not a handshake. */
let api: CenterApi | undefined;
let apiFor: { base: string; token: string } | undefined;

function client(settings: NerveSettings): CenterApi | undefined {
  if (!settings.ownerToken || !settings.uiUrl) return undefined;
  if (!api || apiFor?.base !== settings.uiUrl || apiFor.token !== settings.ownerToken) {
    api = new CenterApi(settings.uiUrl, settings.ownerToken);
    apiFor = { base: settings.uiUrl, token: settings.ownerToken };
  }
  return api;
}

/** The client's session is ended with the half: the next start signs in anew, as a fresh client does. */
function clearClient(): void {
  api = undefined;
  apiFor = undefined;
}

/** Answers the overview; a failure is said, not kept. The client signs in as it needs to -- a poll does not add a
 * sign-in to the center's log. */
async function overview(settings: NerveSettings): Promise<CenterOverview> {
  const c = client(settings);
  if (!c) throw new Error("the center is not set up yet");
  return await c.overview();
}

/** One of the Nerve releases, as the settings page's dropdown shows it. */
interface ReleaseInfo {
  tag: string;
  prerelease: boolean;
  publishedAt?: string;
}

/** The releases, newest first, kept for ten minutes: the dropdown reads them, and the API is not asked twice in a breath. */
let versionsCache: { at: number; list: ReleaseInfo[] } | undefined;

/** The Nerve releases, newest first, as the settings page's dropdown shows them: every release and pre-release. */
async function versions(): Promise<ReleaseInfo[]> {
  if (versionsCache && Date.now() - versionsCache.at < 600_000) return versionsCache.list;
  const res = await fetch("https://api.github.com/repos/prometheion/nerve-protocol/releases?per_page=30", {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`the Nerve releases could not be read (${res.status}): ${res.statusText}`);
  const list = ((await res.json()) as { tag_name: string; prerelease: boolean; published_at?: string }[]).map((r) => ({
    tag: r.tag_name,
    prerelease: r.prerelease,
    publishedAt: r.published_at,
  }));
  versionsCache = { at: Date.now(), list };
  return list;
}

/** The MCP entry as the portal's MCP settings hold it: whether it is registered, on, and where it points. */
function mcpState(): { registered: boolean; on: boolean; url?: string } {
  try {
    const found = portal().mcp.get(MCP_NAME);
    if (!found) return { registered: false, on: false };
    const url = typeof found.entry?.url === "string" ? found.entry.url : undefined;
    return { registered: true, on: found.on !== false, url };
  } catch {
    return { registered: false, on: false };
  }
}

/** Whether an address is one an href takes: http or https, and nothing that could run script in the portal's origin. */
function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** What the panel is told: the container, the center, the nodes, the audit, the setup's state. */
async function status(): Promise<Record<string, unknown>> {
  const settings = load();
  const d = docker();
  const state = await containerState(d).catch(() => "absent");
  const setup = state !== "absent" || settings.ownerToken !== undefined;
  const out: Record<string, unknown> = {
    setup,
    container: state,
    task,
    error: lastError,
    settings: view(settings),
    dashboardUrl: dashboardUrl(settings),
    mcp: mcpState(),
    nodes: [] as CenterNode[],
    sessions: [] as CenterSession[],
    alerts: [] as unknown[],
    audit: [] as unknown[],
    center: undefined,
    centerError: undefined,
  };
  if (state === "running" && settings.ownerToken) {
    try {
      const ov = await overview(settings);
      out.center = { name: ov.center.name, url: ov.center.url, pin: ov.center.pin, mcp: ov.mcp };
      out.nodes = ov.nodes;
      out.sessions = ov.sessions;
      out.alerts = ov.alerts ?? [];
      // The session stands from the overview's call: the audit is asked of the same client, not a second sign-in.
      const audit = await client(settings)!.audit();
      out.audit = (audit.decisions ?? []).slice(0, 30);
    } catch (error) {
      // The center stands but did not answer: what it said is shown, so a broken login is not a quiet empty panel.
      out.centerError = (error as Error).message;
    }
  }
  return out;
}

/**
 * The whole of the setup, as one task: the container made and started, the center waited for, its tokens taken (the
 * owner token from the center itself, the harness token made for the MCP endpoint), the MCP entry written. Says what
 * it did, for the status; the last error stands where one stood.
 */
async function ensureApplied(): Promise<void> {
  task = "making the center stand";
  lastError = undefined;
  try {
    // Everything that can fail before the first await stands inside the try: an unhandled rejection of a server
    // half's code is taken by the extension host as a crash of the half, and the half stays off until it is
    // installed anew or switched off and on.
    // The setup is made to have the center stand: a stop the person left does not stand against it.
    const stood = load();
    const settings = stood.stopped === true ? save({ stopped: false }) : stood;
    const d = docker();
    const done = await ensure(d, settings);
    if (done.length) portal().log(`nerve: ${done.join(", ")}`);
    task = "waiting for the center";
    try {
      await awaitCenter(d);
    } catch (error) {
      // A stop still under way when this half started can leave the container exited here although nobody stopped
      // the center: where it stands exited and the person did not stop it, it is started once more and waited for.
      const state = await containerState(d).catch(() => "absent");
      if ((state === "exited" || state === "dead") && load().stopped !== true) {
        await d.containers.start(CONTAINER);
        await awaitCenter(d);
      } else {
        throw error;
      }
    }
    task = "taking the center's tokens";
    const owner = settings.ownerToken ?? (await ownerToken(d));
    const found: Partial<NerveSettings> = { ownerToken: owner, mcpUrl: mcpAddress(), uiUrl: uiAddress() };
    if (!settings.harnessToken) {
      const c = new CenterApi(uiAddress(), owner);
      const made = await c.createToken("pithagoras");
      found.harnessToken = made.token;
    }
    saveSetup(found);
    task = "registering the MCP endpoint";
    await writeMcpEntry(load());
    task = undefined;
    portal().log("nerve: the center stands; its MCP endpoint is registered");
  } catch (error) {
    task = undefined;
    lastError = (error as Error).message;
    portal().log(`nerve: the setup did not finish: ${lastError}`);
  }
}

/**
 * The MCP entry written as the settings say it: the center's endpoint with the harness token, and -- where the person
 * asked for it (opt-in, off unless set) -- the patterns that put every call of the center's `execute` tool to them
 * before it runs. What the person set on the entry stands beside that: whether it is switched off, its timeout, its
 * description, how its tools are exposed -- only the address, the token and the asking are this extension's to say.
 * The stop of the half switched the entry off and recorded that (`stopOff`): it is switched on again here, and only
 * then; an entry the person switched off themselves stays off. The asking goes both ways: the switch's pattern joins
 * what stands when it is on, and what stands -- less the switch's pattern -- when it is off, so a pattern the person
 * added themselves is never dropped.
 */
async function writeMcpEntry(settings: NerveSettings): Promise<void> {
  if (!settings.harnessToken) return;
  const there = portal().mcp.get(MCP_NAME);
  const kept: Record<string, unknown> = {};
  if (there) for (const key of ["enabled", "timeout", "description", "toolExposure"]) if (key in there.entry) kept[key] = there.entry[key];
  if (settings.stopOff === true && kept.enabled === false) delete kept.enabled;
  const patterns = (Array.isArray(there?.approve) ? there.approve : []).filter((p) => p !== "execute");
  const approve = settings.approveExecute === true ? [...patterns, "execute"] : patterns;
  await portal().mcp.set(
    MCP_NAME,
    {
      ...kept,
      url: mcpAddress(),
      headers: { Authorization: `Bearer ${settings.harnessToken}` },
      description: typeof kept.description === "string" ? kept.description : "Nerve Protocol: the nodes paired with this center, and what runs on them.",
    },
    approve.length ? { approve } : undefined,
  );
  if (settings.stopOff === true) setStopOff(false);
}

/**
 * What a stop does to the MCP entry: it is switched off (`enabled: false`) and kept -- what the person set on it
 * (approve patterns, tool exposure) survives a restart -- and the switch-off is recorded, so the next start switches
 * it on again and only then; an entry that was off already (the person's own switch) stays off and unrecorded. An
 * entry that is gone is not written again. A server that is off is not connected by pi, so no chat tries the stopped
 * center's port.
 */
async function switchOffMcp(): Promise<void> {
  try {
    const there = portal().mcp.get(MCP_NAME);
    if (!there || there.entry.enabled === false) {
      setStopOff(false);
      return;
    }
    // Recorded before the write: a crash between the two leaves a record of an entry that is on, which the next
    // start finds nothing to do for.
    setStopOff(true);
    await portal().mcp.set(MCP_NAME, { ...there.entry, enabled: false }, Array.isArray(there.approve) ? { approve: there.approve } : undefined);
  } catch (error) {
    // The portal refused the entry as it is: it goes, so pi tries no dead port, and the next start writes it anew.
    portal().log(`nerve: the MCP entry could not be switched off for the stop (${(error as Error).message}); it is removed instead`);
    setStopOff(false);
    await portal()
      .mcp.set(MCP_NAME, undefined)
      .catch(() => undefined);
  }
}

export const nerve: ServerHalf = async (portalArg: ServerPortal) => {
  setPortal(portalArg);
  const r = portalArg.router;
  // The portal gives the body parser to the half; the routes that read a body take it from there, as Office's and
  // Nextcloud's do.
  const json = portalArg.http.json();
  // Every route behind the two gates: a request that changes something is the primary person's alone, and a request
  // that is not from this extension's own routes is refused (the portal's proxy marks them).
  r.use(writesFromHere);
  r.use(personGate);

  r.get("/status", async (_req, res) => {
    try {
      res.json(await status());
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  r.get("/settings", (_req, res) => {
    res.json(view(load()));
  });

  r.post("/settings", json, async (req, res) => {
    const given = (req.body ?? {}) as Partial<NerveSettings>;
    // A version pin is checked as it is saved, not only where the center is taken: a pin that is no tag is said so now.
    if (typeof given.version === "string" && given.version.trim() !== "" && !TAG.test(given.version.trim())) {
      res.status(400).json({ error: `the pinned version "${given.version.trim()}" is not a release tag this extension can take` });
      return;
    }
    // The addresses go into an href in the panel and on this page: only http and https may stand there -- a
    // javascript: URL would run script in the portal's origin when it is clicked, in every person's panel.
    for (const key of ["publicUrl", "dashboardUrl"] as const) {
      const value = given[key];
      if (typeof value === "string" && value.trim() !== "" && !isHttpUrl(value.trim())) {
        res.status(400).json({ error: `the ${key} "${value.trim()}" is not an http or https address` });
        return;
      }
    }
    const next = save(given);
    // The center reads its name and its public URL at its start: what changed with it stands for the next start.
    // The asking-before-executing switch stands at once: the MCP entry is written again as the settings say it.
    if (mcpState().registered) {
      try {
        await writeMcpEntry(next);
      } catch (error) {
        portal().log(`nerve: the MCP entry could not be written again: ${(error as Error).message}`);
      }
    }
    res.json(view(next));
  });

  r.post("/setup", (_req, res) => {
    if (task) {
      res.status(409).json({ error: "the setup is already running" });
      return;
    }
    void ensureApplied();
    res.json({ started: true });
  });

  r.post("/start", async (_req, res) => {
    // The person's word that the center stands: a failed attempt's error does not stand over a start that works.
    lastError = undefined;
    try {
      // Starting is the person's word that the center stands: the stop they left does not stand against it.
      save({ stopped: false });
      const done = await ensure(docker(), load());
      // The MCP entry the stop switched off is switched on again: the center stands, so the chats may reach it.
      if (load().stopOff === true && portal().mcp.get(MCP_NAME)) {
        try {
          await writeMcpEntry(load());
        } catch (error) {
          portal().log(`nerve: the MCP entry could not be switched on again: ${(error as Error).message}`);
        }
      }
      res.json({ done });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  r.post("/stop", async (_req, res) => {
    try {
      await docker().containers.stop(CONTAINER);
      // The stop is kept as the settings: the portal's starts leave a stopped center stopped until it is started again.
      save({ stopped: true });
      lastError = undefined;
      res.json({ stopped: true });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  r.post("/remove", async (_req, res) => {
    try {
      await remove(docker());
      // What is removed is removed: the stop stands, so the half's start leaves the removed center removed and the
      // page's "Set up" is what makes it stand again.
      save({ stopped: true });
      lastError = undefined;
      await switchOffMcp();
      res.json({ removed: true });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  r.post("/pair", async (_req, res) => {
    const settings = load();
    const c = client(settings);
    if (!c || !settings.ownerToken) {
      res.status(409).json({ error: "the center is not set up yet" });
      return;
    }
    try {
      res.json(await c.newPairing());
    } catch (error) {
      res.status(502).json({ error: (error as Error).message });
    }
  });

  // The code stands in the body, not in the query: a change is the primary person's alone (who alone can hold a code,
  // as POST /pair is theirs), and the code never stands in a log as a query string would put it.
  r.post("/pair/status", json, async (req, res) => {
    const settings = load();
    const c = client(settings);
    if (!c || !settings.ownerToken) {
      res.status(409).json({ error: "the center is not set up yet" });
      return;
    }
    const given = (req.body ?? {}) as { code?: unknown };
    const code = typeof given.code === "string" ? given.code : "";
    if (!code) {
      res.status(400).json({ error: "no pairing code given" });
      return;
    }
    try {
      res.json(await c.pairingStatus(code));
    } catch (error) {
      res.status(502).json({ error: (error as Error).message });
    }
  });

  r.get("/versions", async (_req, res) => {
    try {
      res.json({ versions: await versions() });
    } catch (error) {
      res.status(502).json({ error: (error as Error).message });
    }
  });

  r.get("/audit", async (_req, res) => {
    const settings = load();
    const c = client(settings);
    if (!c || !settings.ownerToken) {
      res.json({ decisions: [] });
      return;
    }
    try {
      res.json(await c.audit());
    } catch (error) {
      res.status(502).json({ error: (error as Error).message });
    }
  });

  // Where the center stands already, the setup is made anew: the container where it is gone, the tokens where they
  // are lost, the MCP entry where it is not registered. Where the person stopped it, it stays stopped.
  const settings = load();
  if (settings.stopped === true) {
    portal().log("nerve: the center stands stopped, as the person left it");
  } else if (settings.ownerToken !== undefined || (await containerState(docker()).catch(() => "absent")) !== "absent") {
    void ensureApplied();
  }

  return async () => {
    // The portal stopped: the center's container stopped -- not removed, so the volume (the state, the binary, the
    // keys) and the settings stay where they are and the start is quick -- and the MCP entry switched off and kept,
    // so what the person set on it survives and no chat tries the stopped center's port. The stop is awaited, so a
    // start that follows does not find the container mid-stop. The next start makes the center stand again, unless
    // the person stopped it.
    await switchOffMcp();
    clearClient();
    await docker()
      .containers.stop(CONTAINER)
      .catch(() => undefined);
  };
};

export default nerve;
