# draum

`@pithagoras/draum` gives every agent in the portal [draum](https://github.com/prometheion/draum): a three.js game
engine shaped like Godot (scenes of nodes, scripts, signals, input, sound), made for agents. A game is a folder of plain
files, which the agent writes with its own file tools, and runs headless, draws, inspects and playtests with the `draum`
command. It runs in the headless Chromium of skap's runtime, on the CPU, so it needs no GPU and no container.

There is no panel. The agent works in its shell and on the files, and when you want to play the game, or edit it with
the agent, it starts draum's studio as a background job, which you open in the portal's Browser.

draum builds on skap's extension, [`@pithagoras/skap`](../skap/README.md) (`pithagoras.requires`): it runs with the
headless shell, the libraries and the fonts that skap's runtime installs, and the game's 3D assets are skap's.

## Installing

Install `npm:@pithagoras/skap`, then `npm:@pithagoras/draum` (Settings → Extensions → Discover → **Install by
name**); draum does not start without skap's extension, and Settings → Extensions says so. Then open Settings → draum
and press **Install**:

1. where skap's runtime is not installed yet, it is installed first, as Settings → skap installs it;
2. draum and its npm packages, skap among them, from the npm registry (`draum@<the version this extension pins>`),
   with npm's scripts off;
3. the headless shell its Playwright asks for, through skap's runtime, which installs it beside its own where the
   revision differs;
4. the `draum` command in the portal's `BIN_DIR`, which is on every agent's PATH, and the draum skill.

Last, it makes a starter game with `draum init` and runs `draum check` on it, so a draum that cannot run a game is
never offered. The page shows each step's lines, and what is installed: draum's version, the skap it uses and
Playwright's. **Update to …** appears when an update of the extension pins another draum.

Only the portal's primary person installs or removes it, and only from the portal's own pages.

## What the agent gets

Once draum and skap's runtime are both there, every chat's pi is given the draum skill: the one draum writes itself
(`draum skill --install`, an overview with a reference for each part of the engine, skap's guide among them), with a
short part on the portal after it: that `draum` and `skap` are on PATH, how to start the studio as a background job,
and how to stop it. Chats that are open are loaded again when either comes or goes: with skap's runtime removed, the
draum skill goes too.

## Playing the game

Ask the agent to start the studio. It starts it from the chat's folder and leaves it running:

```bash
mkdir -p .draum && draum dev <game folder> > .draum/dev.log 2>&1 & echo $!
```

The job is in the Terminal's Background tab. The studio listens on `http://127.0.0.1:3090/` (or the next free port),
which the agent opens in the Browser if it has the browser tools, or tells you to open there. You play the game with
hot reload, pause and step it, inspect nodes and edit scenes and scripts, in the same files the agent edits, and pin
notes for it. While it runs, the agent's draum commands on that game use its warm browser. The agent stops it with
`kill <pid>`, or you do from the Background tab.

## What it needs

What skap's runtime needs (its README says it): `EXECUTOR=host`, a Debian or Ubuntu system on x64 that skap's
Playwright knows, `apt-get` and `dpkg-deb`, and the network while it installs. draum adds its npm packages beside it.

## Where it is

draum is in `<DATA_DIR>/agent-files/%40pithagoras%2Fdraum`, which every agent can read and run and none can write:

```text
tools/       npm's install of draum, with the skap it is built on
bin/draum    draum, with skap's runtime in its environment
skills/      the draum skill (skills/draum/SKILL.md and references/)
installed.json
```

`<BIN_DIR>/draum` is a short script that runs `bin/draum`, marked as this extension's, as skap's is.

## Security

- The studio has no password when it listens on 127.0.0.1, as draum's CLI starts it: while it runs, anything on the
  machine can reach it, other agents' shells included, and it writes the game's files. Stop it when you are done.
- draum is the agents' to read and run, and only the portal writes it. npm installs it with `--ignore-scripts`.

## Removing it

Press **Remove** on Settings → draum before you uninstall the extension: it takes draum's folder and the `draum`
command away, and leaves skap's runtime, which Settings → skap removes. Uninstalling the extension alone leaves them, as
the portal has no hook for it. The games the agents made stay where they are.

## Settings

The portal's environment, for a test:

| Variable | |
| --- | --- |
| `DRAUM_FROM` | Another npm spec to install than the release this version pins: a tarball of an unreleased draum, say |

## Developing

```bash
npm run build -w draum
npm test -w draum
./scripts/pithagoras.sh && PITHAGORAS_DIR=$PWD/.pithagoras npm run test:portal -w draum
```

The unit tests run the install with commands that do what npm and draum leave behind, on skap's runtime as skap's half
gives it; the portal-tier tests start skap's half and draum's in Pithagoras' own extension host, and check what draum
is given and that a chat's pi is offered both skills.
