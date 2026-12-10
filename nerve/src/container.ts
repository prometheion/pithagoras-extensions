/**
 * The center's container: one per portal, made and kept by this extension through Docker for extensions. The center
 * is a static program from the Nerve releases; the container is a small Linux that takes it at its first start (the
 * release's own download address, into the extension's volume, so an update of the release is a removal of the
 * container's binary and a start), and then runs it in the foreground.
 *
 * It shares the portal's network namespace (Docker's `sharedNetwork`): the center's MCP endpoint then stands on the
 * portal's own loopback, plain http as the center serves it there, and pi reaches it without a certificate of its own
 * to trust. The web UI and the node link listen beyond loopback, where the center serves them with TLS and its own
 * certificate -- that is how nodes and the dashboard reach it from other machines.
 */
import type { Docker } from "../../shared/docker-api";
import { centerFetch } from "./net";
import { saveSetup, type NerveSettings } from "./config";

/** The Nerve releases' home: where the center's program is taken from, and where its tags are read. */
const REPO = "prometheion/nerve-protocol";

/** A tag as the container's shell may take it: letters, digits, dot, dash, underscore -- and nothing that could close
 * the quote it stands in, or start a command of its own. */
export const TAG = /^[A-Za-z0-9._-]+$/;

/**
 * The release's tag the center is taken from: the one the settings pin, or the newest of the releases -- release or
 * pre-release alike, the releases standing newest first, so a release that supersedes its pre-releases is taken and
 * not the pre-release of the same version. Read from the GitHub API, which needs no token at this rate. Where the
 * releases cannot be read (no reach, no answer in time, none left), the `fallback` -- the tag the center was last
 * taken at -- stands instead, so a portal that cannot reach the releases still starts its center; where no tag stands
 * in its place either, the failure is the setup's to say. The tag stands in the container's shell script and in the
 * download address, so it is checked to be a tag and nothing else.
 */
export async function resolveTag(pinned?: string, fallback?: string): Promise<string> {
  if (pinned && pinned.trim() !== "") {
    const tag = pinned.trim();
    if (!TAG.test(tag)) throw new Error(`the pinned version "${tag}" is not a release tag this extension can take`);
    return tag;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`the Nerve releases could not be read (${res.status}): ${res.statusText}`);
    const releases = (await res.json()) as { tag_name: string; prerelease: boolean }[];
    const newest = releases[0];
    if (!newest) throw new Error("the Nerve releases hold nothing to take");
    if (!TAG.test(newest.tag_name)) throw new Error(`the newest release is tagged "${newest.tag_name}", which is not a tag this extension can take`);
    return newest.tag_name;
  } catch (error) {
    if (fallback && TAG.test(fallback)) return fallback;
    throw error;
  }
}

/** Where the center's program for one architecture stands, at one tag. */
export const downloadUrl = (tag: string, arch: string): string =>
  `https://github.com/${REPO}/releases/download/${tag}/nerve-center-${arch}-linux`;

/** The container, the volume and the network, by their names: this extension's alone. */
export const CONTAINER = "pithagoras-nerve-center";
export const VOLUME = "pithagoras-nerve";
export const IMAGE = "alpine:3.20";

/** The ports inside the container's world (the portal's, as it shares its network namespace). */
export const NODE_PORT = 7443; // where nodes dial in, TLS with the center's certificate
export const UI_PORT = 7480; // the center's web UI, TLS beyond loopback
export const MCP_PORT = 7481; // the MCP endpoint for harnesses, plain http on the loopback

/** Where the center's state stands in the container: the volume, and the binary the first start downloads into it. */
const STATE = "/state";
const BIN = STATE + "/bin/nerve-center";

/** What the container runs: the release's program, taken into the volume where it is not there at the tag it is
 * wanted at, then the center itself. The tag stands beside the program in the volume, so a changed tag -- a new
 * pre-release, a pin in the settings -- takes the program anew at the next start. */
function bootstrap(tag: string, url: string): string {
  return [
    "set -eu",
    `mkdir -p ${STATE}/bin`,
    `WANT="${tag}"`,
    `HAVE="$(cat ${STATE}/version 2>/dev/null || true)"`,
    `if [ ! -x ${BIN} ] || [ "$HAVE" != "$WANT" ]; then`,
    `  echo "nerve: taking the center from the Nerve releases ($WANT)" >&2`,
    `  wget -qO ${BIN}.part "${url}"`,
    `  mv ${BIN}.part ${BIN}`,
    `  chmod +x ${BIN}`,
    `  echo "$WANT" > ${STATE}/version`,
    "fi",
    `exec ${BIN}`,
  ].join("\n");
}

/** What the container is made with, from the settings and the tag the center is taken from: Docker's own create body. */
export function spec(settings: NerveSettings, networkMode: string, tag: string): Record<string, unknown> {
  const env = [
    `NERVE_CENTER_STATE_DIR=${STATE}`,
    `NERVE_CENTER_NAME=${settings.name}`,
    `NERVE_CENTER_LISTEN=0.0.0.0:${NODE_PORT}`,
    `NERVE_CENTER_UI=0.0.0.0:${UI_PORT}`,
    `NERVE_CENTER_MCP=127.0.0.1:${MCP_PORT}`,
  ];
  if (settings.publicUrl) env.push(`NERVE_CENTER_PUBLIC_URL=${settings.publicUrl}`);
  return {
    Image: IMAGE,
    Env: env,
    Cmd: ["/bin/sh", "-c", bootstrap(tag, downloadUrl(tag, settings.arch))],
    HostConfig: {
      NetworkMode: networkMode,
      RestartPolicy: { Name: "unless-stopped" },
      Binds: [`${VOLUME}:${STATE}`],
    },
  };
}

/** The address the portal reaches the center's MCP endpoint at: its loopback, plain http, as the center serves it there. */
export const mcpAddress = (): string => `http://127.0.0.1:${MCP_PORT}/mcp`;

/** The address the portal reaches the center's web UI API at: its loopback, TLS with the center's own certificate. */
export const uiAddress = (): string => `https://127.0.0.1:${UI_PORT}`;

/** Where a browser opens the center's pages: what the person set, else the center's own address on this machine. */
export function dashboardUrl(settings: NerveSettings): string {
  if (settings.dashboardUrl) return settings.dashboardUrl;
  const host = settings.publicUrl ? safeHost(settings.publicUrl) : undefined;
  return host ? `https://${host}:${UI_PORT}` : `https://127.0.0.1:${UI_PORT}`;
}

function safeHost(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.hostname || undefined;
  } catch {
    return undefined;
  }
}

/** The container as Docker has it now: nothing where there is none. */
export async function containerState(d: Docker, name = CONTAINER): Promise<string> {
  const found = await d.containers.get(name);
  return found?.state ?? "absent";
}

/** Whether the container's environment is what this extension asked for: only the entries this extension writes
 * (the ones starting with `NERVE_CENTER_`) are compared -- the image's own (its `PATH` and the like) stand beside
 * them in Docker's `Config.Env` and are not this extension's to say, and comparing them would make every container
 * look changed and be made anew on every call. */
export function envMatches(inspectEnv: string[], wantedEnv: string[]): boolean {
  const own = (env: string[]) => JSON.stringify(env.filter((e) => e.startsWith("NERVE_CENTER_")).sort());
  return own(inspectEnv) === own(wantedEnv);
}

/**
 * The container made and started, from the settings and the tag the center is taken from: the volume there, the image
 * taken, the container made anew where what it was made with is no longer what the settings say (the name, the
 * architecture, the public URL, the tag), and started where it stands stopped. Says what it did, for the status.
 */
export async function ensure(d: Docker, settings: NerveSettings): Promise<string[]> {
  const done: string[] = [];
  // The tag the center was last taken at stands where the releases cannot be read; a tag read anew is kept for the next time.
  const tag = await resolveTag(settings.version, settings.resolvedTag);
  if (tag !== settings.resolvedTag) saveSetup({ resolvedTag: tag });
  await d.volumes.create(VOLUME);
  const networkMode = await d.sharedNetwork();
  if (!(await d.images.present(IMAGE))) {
    done.push(`taking the image ${IMAGE}`);
    await d.images.ensure(IMAGE);
  }
  const found = await d.containers.get(CONTAINER);
  const wanted = JSON.stringify(spec(settings, networkMode, tag));
  if (found) {
    const inspect = (await d.containers.inspect(CONTAINER)) as { Config?: { Env?: string[]; Cmd?: string[] }; HostConfig?: { NetworkMode?: string } } | undefined;
    const env = inspect?.Config?.Env ?? [];
    const cmd = inspect?.Config?.Cmd ?? [];
    const same =
      inspect?.HostConfig?.NetworkMode === networkMode &&
      envMatches(env, (spec(settings, networkMode, tag) as { Env: string[] }).Env) &&
      JSON.stringify(cmd) === JSON.stringify((spec(settings, networkMode, tag) as { Cmd: string[] }).Cmd);
    if (!same) {
      done.push(`making the container anew (its settings changed)`);
      await d.containers.remove(CONTAINER);
      await d.containers.create(CONTAINER, spec(settings, networkMode, tag) as never);
      await d.containers.start(CONTAINER);
      return done;
    }
    if (found.state !== "running") {
      done.push("starting the container");
      await d.containers.start(CONTAINER);
    }
    return done;
  }
  done.push("making the container");
  await d.containers.create(CONTAINER, spec(settings, networkMode, tag) as never);
  await d.containers.start(CONTAINER);
  return done;
}

/** The container stopped and gone; the volume (the state, the binary, the keys) stays, so the next setup keeps them. */
export async function remove(d: Docker): Promise<void> {
  await d.containers.remove(CONTAINER);
}

/**
 * Waits until the center answers on its web UI address -- the pages up, the login asked for -- and says how long it
 * took and what stood in the way. The first start takes the release's download with it, so this is patient.
 */
export async function awaitCenter(d: Docker, withinMs = 180_000): Promise<void> {
  const give = Date.now() + withinMs;
  let last = "";
  for (;;) {
    const state = await containerState(d);
    if (state === "exited" || state === "dead") {
      const log = await d.containers.logs(CONTAINER, { tail: 20 }).catch(() => "");
      throw new Error(`the center's container ${state}: ${log.trim() || "nothing in its log"}`);
    }
    try {
      // The pages answer over TLS with the center's own certificate; the status of the session is all that is asked.
      const res = await centerFetch(uiAddress() + "/api/session");
      if (res.status === 200 || res.status === 401) return;
      last = `the pages answered ${res.status}`;
    } catch (error) {
      last = (error as Error).message;
    }
    if (Date.now() >= give) throw new Error(`the center did not come up within ${Math.round(withinMs / 1000)}s: ${last}. Its log is in Settings -> Docker.`);
    await new Promise((wait) => setTimeout(wait, 1_000));
  }
}

/**
 * The owner token, from the center itself: its own `owner-token` command, run in the container, reads it from the
 * state the center keeps. The token is shown once and kept where the setup put it; this reads it again whenever it is
 * needed (a settings save that lost it, a new session after a long stop).
 */
export async function ownerToken(d: Docker): Promise<string> {
  const res = await d.containers.exec(CONTAINER, [BIN, "owner-token"], { timeoutMs: 30_000 });
  const out = res.output ?? "";
  // The token as the whole word of the center's own `Token` row, a whole non-blank run where the row is not there:
  // a character class would cut a token with a dash or an underscore of its own short (an owner may write a token of
  // their own into the state), and the cut token would fail every sign-in after.
  const row = /^\s*Token\s*[:=]?\s+(\S+)/im.exec(out);
  const token = row?.[1] ?? /nrv_\S+/.exec(out)?.[0];
  if (!token || !token.startsWith("nrv_")) {
    // What the center said is kept out of the message: it may hold a token of the owner's own making, and the message
    // stands in the status for every signed-in person of the portal. The exit code says as much as is needed.
    throw new Error(`the center did not answer an owner token (exit code ${res.exitCode ?? "none"})`);
  }
  return token;
}
