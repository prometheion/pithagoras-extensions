/** What the container is made with, and the addresses the portal reaches the center at: the create body's shape,
 * the bootstrap's download, and the dashboard's way -- each without Docker, on the spec alone. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTAINER, VOLUME, IMAGE, NODE_PORT, UI_PORT, MCP_PORT, spec, mcpAddress, uiAddress, dashboardUrl } from "../src/container.ts";
import { defaults } from "../src/config.ts";

test("the container is made with the center's own world: the volume, the shared network, the restart policy", () => {
  const s = spec(defaults(), "container:pithagoras");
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
  const withUrl = spec({ ...defaults(), publicUrl: "https://nerve.example.org:7443" }, "container:pithagoras");
  assert.ok((withUrl.Env as string[]).includes("NERVE_CENTER_PUBLIC_URL=https://nerve.example.org:7443"));
});

test("the bootstrap takes the release's program for the architecture, once, into the volume", () => {
  const s = spec({ ...defaults(), arch: "aarch64" }, "container:pithagoras");
  const cmd = (s.Cmd as string[]).join(" ");
  assert.ok(cmd.includes("nerve-center-aarch64-linux"));
  assert.ok(cmd.includes("releases/latest/download"));
  assert.ok(cmd.includes("exec /state/bin/nerve-center"));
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
