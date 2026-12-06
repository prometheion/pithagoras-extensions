# skap

`@pithagoras/skap` gives every agent in the portal [skap](https://github.com/prometheion/skap): 3D game assets made as
plain three.js files (`<name>.asset.js`), which the agent writes with its own file tools and renders, checks and exports
with the `skap` command. Renders run in a headless Chromium on the CPU, so it needs no GPU and no container.

There is no panel. The agent works in its shell and on the files, as it does with any CLI, and when you want to watch
an asset live it starts skap's viewer as a background job, which you open in the portal's Browser.

## Installing

Settings → Extensions → Discover → **Install by name**: `npm:@pithagoras/skap`. Then open Settings → skap and press
**Install**. That installs skap's runtime, which every agent shares:

1. skap and its npm packages, from the npm registry (`skap@<the version this extension pins>`), with npm's scripts
   off;
2. Chromium's headless shell, through the Playwright that skap brings;
3. the libraries and fonts the shell needs, as Debian or Ubuntu packages from the system's own apt sources, downloaded
   and unpacked into the runtime's folder (nothing is installed into the system);
4. the `skap` command in the portal's `BIN_DIR`, which is on every agent's PATH, and the skap skill.

Last, it makes a crate with `skap init` and runs `skap check` on it, so a runtime that cannot render is never offered.
The page shows each step's lines as they come, and what is installed: skap's version, Playwright's, the shell's
revision, the system and how many packages were unpacked. **Update to …** appears when an update of the extension pins
another skap; **Install again** makes the runtime anew.

Only the portal's primary person installs or removes it, and only from the portal's own pages.

## What the agent gets

Once the runtime is there, every chat's pi is given the skap skill (pi's `resources_discover`): skap's own guide (its
`templates/AGENTS.md`, as the installed release has it) under a skill's frontmatter, with a short part on the portal
after it: that `skap` is on PATH, how to start the viewer as a background job, and how to stop it. Chats that are open
are loaded again when the runtime comes or goes, so the skill is there, or gone, at once.

The agent uses skap as anywhere else: `skap init`, `skap render`, `skap check`, `skap export`, `skap feedback` and the
rest, on the files in its own folder.

## Watching an asset

Ask the agent to show you the asset. It starts the viewer from the chat's folder and leaves it running:

```bash
mkdir -p .skap && skap view <asset or folder> > .skap/view.log 2>&1 & echo $!
```

The job is in the Terminal's Background tab. The viewer listens on `http://127.0.0.1:3080/` (or the next free port),
which the agent opens in the Browser if it has the browser tools, or tells you to open there. While it runs, the
agent's skap commands on that folder use its warm browser, and the notes you pin on an asset's parts in the viewer
reach the agent through `skap feedback`. The agent stops it with `kill <pid>`, or you do from the Background tab.

## What it needs

- `EXECUTOR=host`: the command and the runtime are on the portal's machine, where the agents' shells run then. With
  pi in containers the page says so, and chats get neither.
- A Debian or Ubuntu system on x64 that skap's Playwright has a list of Chromium's libraries for (Debian 12 and 13,
  Ubuntu 22.04, 24.04 and 26.04 with Playwright 1.65), as Pithagoras' image is, with `apt-get` and `dpkg-deb`. It was
  tested with the portal running as root, as it does in that image.
- The network, for npm, Playwright's download hosts and the apt sources, while it installs. Nothing is fetched after.
- About 0.3 GB on disk.

## Where it is

The runtime is in `<DATA_DIR>/agent-files/%40pithagoras%2Fskap`, beside the extension's own data folder, which no
agent can read. That folder can be read and run by every agent and written by none:

```text
tools/      npm's install of skap and its packages
browsers/   Chromium's headless shell (PLAYWRIGHT_BROWSERS_PATH)
system/     the libraries and fonts the shell needs, unpacked, and fontconfig's file
bin/skap    skap, with those in its environment
skills/     the skap skill
installed.json
```

`<BIN_DIR>/skap` is a short script that runs `bin/skap`, marked as this extension's: the extension never touches a
`skap` there that is not its own, and says so. Before the runtime is installed, or after a failed install, there is no
`skap` command; while it is installed again, the command says that skap is not ready.

## Security

- The viewer has no password when it listens on 127.0.0.1, as skap's CLI starts it: while it runs, anything on the
  machine can reach it, other agents' shells included, and it writes files in the folder it shows. Stop it when you
  are done. skap keeps the token of its warm job in `.skap/server.json` in that folder.
- The runtime is the agents' to read and run, and only the portal writes it. npm installs it with `--ignore-scripts`,
  and the apt packages are unpacked, never installed, so no package's script runs as the portal.
- Installs come from the npm registry, Playwright's hosts and the system's apt sources, over their own checks
  (npm's integrity, apt's signatures).

## Removing it

Press **Remove** on Settings → skap before you uninstall the extension: it takes the runtime's folder and the `skap`
command away. Uninstalling the extension alone leaves them, as the portal has no hook for it. The files the agents made
stay where they are.

## Settings

The portal's environment, for a test:

| Variable | |
| --- | --- |
| `SKAP_FROM` | Another npm spec to install than the release this version pins: a tarball of an unreleased skap, say |

## Developing

```bash
npm run build -w skap
npm test -w skap
./scripts/pithagoras.sh && PITHAGORAS_DIR=$PWD/.pithagoras npm run test:portal -w skap
```

The unit tests run the install with commands that do what npm, Playwright, apt and dpkg-deb leave behind; the
portal-tier tests start the server half in Pithagoras' own extension host, and check that a chat's pi is offered the
skill.

draum ([`@pithagoras/draum`](../draum/README.md)) builds on this extension: it runs with skap's runtime, which this
half gives it.
