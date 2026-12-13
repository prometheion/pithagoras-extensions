/** What the container is made with, and the addresses the portal reaches the center at: the create body's shape,
 * the bootstrap's download, and the dashboard's way -- each without Docker, on the spec alone. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTAINER, VOLUME, IMAGE, NODE_PORT, UI_PORT, MCP_PORT, spec, mcpAddress, uiAddress, dashboardUrl, resolveTag, downloadUrl, envMatches } from "../src/container.ts";
import { defaults } from "../src/config.ts";

test("the container is made with the center's own world: the volume, the shared network, the restart policy", () => {
  const s = spec(defaults(), "container:pithagoras", "pre3-v0.1.0");
  const host = s.HostConfig as Record<string, unknown>;
  assert.equal(s.Image, IMAGE);
  assert.equal(host.NetworkMode, "container:pithagoras");
  assert.deepEqual(host.Binds, [`${VOLUME}:/state`]);
  assert.deepEqual(host.RestartPolicy, { Name: "unless-stopped" });
  const env = s.Env as string[];
  assert.ok(env.includes("NERVE_CENTER_STATE_DIR=/state"));
  assert.ok(env.includes(`NERVE_CENTER_LISTEN=0.0.0.0:${NODE_PORT}`));
  assert.ok(env.includes(`NERVE_CENTER_UI=0.0.0.0:${UI_PORT}`));
  assert.ok(env.includes(`NERVE_CENTER_MCP=127.0.0.1:${MCP_PORT}`));
  assert.ok(env.some((e) => e.startsWith("NERVE_CENTER_NAME=")));
  // The public URL stands only where it was set: the center takes its own address then.
  assert.ok(!(s.Env as string[]).some((e) => e.startsWith("NERVE_CENTER_PUBLIC_URL=")));
  const withUrl = spec({ ...defaults(), publicUrl: "https://nerve.example.org:7443" }, "container:pithagoras", "pre3-v0.1.0");
  assert.ok((withUrl.Env as string[]).includes("NERVE_CENTER_PUBLIC_URL=https://nerve.example.org:7443"));
});

test("the bootstrap takes the release's program for the architecture, at the tag it is wanted at, into the volume", () => {
  const s = spec({ ...defaults(), arch: "aarch64" }, "container:pithagoras", "pre3-v0.1.0");
  const cmd = (s.Cmd as string[]).join(" ");
  assert.ok(cmd.includes("nerve-center-aarch64-linux"));
  assert.ok(cmd.includes("releases/download/pre3-v0.1.0"));
  assert.ok(cmd.includes("exec /state/bin/nerve-center"));
  // The tag stands beside the program in the volume: a changed tag takes the program anew.
  assert.ok(cmd.includes('WANT="pre3-v0.1.0"'));
  assert.ok(cmd.includes("/state/version"));
});

test("the tag: the one the settings pin, or the newest of the releases, release or pre-release alike", async () => {
  // A pinned tag stands as it is, without a word to the releases.
  assert.equal(await resolveTag("v0.0.8"), "v0.0.8");
  assert.equal(await resolveTag("  pre3-v0.1.0  "), "pre3-v0.1.0");
  // A pin that is no tag is refused: the container's shell script takes it as it stands.
  await assert.rejects(() => resolveTag('x" ; rm -rf / ; "'), /not a release tag/);
  // Unpinned: the newest of the releases, read from the releases themselves -- against a stand-in, never the live
  // API. A release that supersedes its pre-releases is taken, not the pre-release of the same version.
  const real = globalThis.fetch;
  const releases = (list: unknown[]) => (async () => new Response(JSON.stringify(list))) as typeof fetch;
  try {
    globalThis.fetch = releases([{ tag_name: "v0.1.0", prerelease: false }, { tag_name: "pre3-v0.1.0", prerelease: true }]);
    assert.equal(await resolveTag(), "v0.1.0");
    // Where the newest stands a pre-release, that is taken -- the center's newest work stands there until it is a release.
    globalThis.fetch = releases([{ tag_name: "pre8-v0.2.0", prerelease: true }, { tag_name: "v0.1.0", prerelease: false }]);
    assert.equal(await resolveTag(), "pre8-v0.2.0");
    // Where no release stands, the setup is told so.
    globalThis.fetch = releases([]);
    await assert.rejects(() => resolveTag(), /nothing to take/);
  } finally {
    globalThis.fetch = real;
  }
});

test("the container's own environment is what is compared: the image's PATH stands beside it, unchanged", () => {
  const wanted = spec(defaults(), "container:pithagoras", "pre3-v0.1.0").Env as string[];
  // Docker's Config.Env holds the image's own entries beside the ones this extension wrote: they are not a change.
  const withImageEnv = [...wanted, "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"];
  assert.ok(envMatches(withImageEnv, wanted));
  // What this extension writes is compared: a changed name is a change.
  const changed = wanted.map((e) => (e.startsWith("NERVE_CENTER_NAME=") ? "NERVE_CENTER_NAME=anders" : e));
  assert.ok(!envMatches([...changed, "PATH=/usr/bin"], wanted));
  // An entry the image holds that this extension does not write is no change either way.
  assert.ok(!envMatches([...wanted, "HOME=/root"], [...wanted, "NERVE_CENTER_NAME=anders"]));
});

test("where the releases cannot be read, the tag the center was last taken at stands instead", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    // The last tag stands: a portal that cannot reach the releases still takes its center at the tag it knows.
    assert.equal(await resolveTag(undefined, "pre3-v0.1.0"), "pre3-v0.1.0");
    // A fallback that is no tag is no fallback: the failure stands as it is.
    await assert.rejects(() => resolveTag(undefined, 'x" ; rm -rf / ; "'), /network down/);
    // Without one, the failure is the setup's to say.
    await assert.rejects(() => resolveTag(), /network down/);
    // A pin never asks the releases, so it stands even where they are gone.
    assert.equal(await resolveTag("v0.0.8", "pre3-v0.1.0"), "v0.0.8");
  } finally {
    globalThis.fetch = real;
  }
});

test("the download address: the release's program for one architecture, at one tag", () => {
  assert.equal(
    downloadUrl("pre3-v0.1.0", "x86_64"),
    "https://github.com/prometheion/nerve-protocol/releases/download/pre3-v0.1.0/nerve-center-x86_64-linux",
  );
});

test("the addresses: the MCP endpoint plain on the loopback, the pages over TLS, the dashboard where the browser opens it", () => {
  assert.equal(mcpAddress(), "http://127.0.0.1:7481/mcp");
  assert.equal(uiAddress(), "https://127.0.0.1:7480");
  assert.equal(dashboardUrl(defaults()), "https://127.0.0.1:7480");
  assert.equal(dashboardUrl({ ...defaults(), publicUrl: "https://nerve.example.org:7443" }), "https://nerve.example.org:7480");
  assert.equal(dashboardUrl({ ...defaults(), dashboardUrl: "https://nerve.home:7480" }), "https://nerve.home:7480");
});

test("the names are this extension's alone", () => {
  assert.equal(CONTAINER, "pithagoras-nerve-center");
  assert.equal(VOLUME, "pithagoras-nerve");
});
