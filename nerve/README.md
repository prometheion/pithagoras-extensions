# Nerve for Pithagoras

`@pithagoras/nerve` brings the [Nerve Protocol](https://github.com/prometheion/nerve-protocol) into Pithagoras: the
extension sets up a **nerve-center** in a container of its own through Docker for extensions, registers the center's
MCP endpoint in pi's MCP config so every agent can reach the paired nodes, and adds a Nerve panel to every chat with
the center's **nodes** (online or not), the **sessions** they serve, **what ran on them** (the center's audit) and the
way to the center's **dashboard**.

## What it needs

- Pithagoras 0.3.0 or later, which runs MCP servers on pi's own support and has the `approve` option of
  `portal.mcp.set`, and [Docker for extensions](https://thecodacus.github.io/pithagoras/guide/docker)
  (`pithagoras-docker` 1.3.0 or later), which installing this extension from npm brings along with the portal's
  `requires`. A Linux host with Docker Engine 28.0 or later that the portal can reach, as for any container it runs.
- Nothing else: the center is a static program from the [Nerve releases](https://github.com/prometheion/nerve-protocol/releases),
  taken at the container's first start into the extension's volume. No account, no cloud.

## What you get

### One-click setup

**Settings ▸ Nerve ▸ Set up the Nerve center** (or the button in the chat's Nerve panel) makes the whole stand:

1. the container (`pithagoras-nerve-center`, Alpine, the center's program downloaded into the volume
   `pithagoras-nerve` at its first start),
2. the center waited for, its **owner token** taken from the center itself,
3. a **harness token** made for the MCP endpoint,
4. the MCP entry `nerve` written into pi's config — the center's `list` and `execute` tools.

Opt-in: **Settings ▸ Nerve ▸ Ask before running something on a node** puts every call of the center's `execute` tool
to you before it runs (Settings ▸ Tools shows the list). Off — the default — it runs as the center's own checkers
allow it.

### The version

The center is taken from the Nerve releases: the **newest pre-release** by default (the releases' own `latest` skips
them, and the center's newest work stands there until it is a release). **Settings ▸ Nerve ▸ Version** pins any
release or pre-release from a dropdown of them all; a changed version takes the program anew at the next start. Where
the releases cannot be read, the center is taken at the tag it was last taken at, so a portal without reach to the
releases still starts its center.

The container shares the portal's network namespace: the MCP endpoint stands on the portal's own loopback
(`http://127.0.0.1:7481/mcp`, plain http as the center serves it there), the web UI and the node link listen beyond
loopback, where the center serves them with TLS and its own certificate.

### Pairing nodes

**Pair a machine** in the chat's Nerve panel makes a pairing code with the link the machine's Nerve app opens and the
PIN to confirm; the panel watches until the machine has taken it. The center's own web UI (the dashboard) does the
rest: caps, checkers, what each node may run.

### The panel beside the chat

The nodes paired with the center — online or not, with their platform — the sessions they serve, the center's audit
(newest first: what ran where, and whether it was allowed), and the way to the dashboard. Where no center stands yet,
the panel says that, with the one button that makes it stand.

### The dashboard

The center's own web UI is **not** copied into Pithagoras: the panel links to it (Settings ▸ Nerve says where the
browser opens it). Everything needed for the quick setup is in Pithagoras; the rest — caps, checkers, tokens, the
full node management — stays in the center's web UI or its desktop app.

## Settings

**Settings ▸ Nerve**: the center's name, its architecture, the public URL nodes reach it at, the dashboard URL, the
asking-before-executing switch, and the setup's buttons (start, stop, remove the container — the volume, the state and
the keys stay). A **stop stands**: the portal's starts leave a stopped center stopped until it is started again. The
tokens are the setup's alone: whether they are set, and nothing of them, is all the page says.

## Development

```sh
npm install          # at the repo root, with the workspace
cd nerve
npm run build        # web/ and server.js, then tsc
npm test             # the settings, the container's spec and the center's API, against stand-ins
```

The server half's routes are under `/api/x/@pithagoras/nerve`: `/status`, `/settings`, `/setup`, `/start`,
`/stop`, `/remove`, `/pair`, `/pair/status` (POST, the code in the body), `/versions`, `/audit`. A request that
changes something is the portal's primary person's alone.

## License

Apache-2.0, as the repo's. The Nerve Protocol is Apache-2.0 too; this extension is not made or endorsed by the Nerve
project — "Nerve" names the protocol it talks to.
