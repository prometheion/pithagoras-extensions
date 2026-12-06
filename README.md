# Pithagoras-Extensions
A wild collection of extensions for the Pithagoras Agent.

Each extension here is for [Pithagoras](https://github.com/thecodacus/pithagoras), lives in a folder of its own and is
a separate npm package. You install the ones you want into your portal; nothing here is installed by default.

## Extensions

- [Blender](blender/README.md) (`@pithagoras/blender`): a headless Blender 5.2 in a container on the portal's Docker
  host, its tools in every chat, and its live viewport in a panel beside the chat.
- [draum](draum/README.md) (`@pithagoras/draum`): draum, a three.js game engine shaped like Godot and made for agents,
  for every agent: its CLI on PATH and its skill in every chat. The agent starts its studio as a background job, and
  you play the game in the portal's Browser. It builds on skap's extension, and needs no container.
- [Godot](godot/README.md) (`@pithagoras/godot`): the real Godot 4.7 editor on the GPU, run in a container through
  Docker for extensions, its 30 tools in every chat and its live screen in a panel beside the chat.
- [Inline UI](inline-ui/README.md) (`@pithagoras/inline-ui`): the agent shows you an interactive card of its
  own HTML in the chat, sandboxed and with no network, and what you do in it comes back to the agent as events. It
  needs no container and no Docker.
- [Nextcloud](nextcloud/README.md) (`@pithagoras/nextcloud`): your Nextcloud in the portal: the community's
  Nextcloud MCP server, one per instance, in a container through Docker for extensions, its tools in every chat,
  and its ten tabs — Files (sharing built in), Deck, Calendar, Contacts, Mail, News, Collectives, Cookbook,
  Shopping List and Notes — in a panel beside the chat.
- [Office](office/README.md) (`@pithagoras/office`): Word and Excel documents that you edit in a real OnlyOffice Document
  Server editor in the portal, which the extension runs in a container through Docker for extensions, and that the
  agent reads and edits through tools of its own.
- [skap](skap/README.md) (`@pithagoras/skap`): skap, 3D game assets as plain three.js files, for every agent: its CLI
  and a headless Chromium to render with, on PATH, and its skill in every chat. The agent starts its viewer as a
  background job, and you watch it in the portal's Browser. It needs no container and no Docker.

Blender and Godot each run their server in a container that the extension makes through Docker for extensions, from an
image tagged with the package's version, so an update of the extension updates its server too. The agent gets the
server's tools as the extension's own tool group, and the panel reaches the server through the portal's sign-in, so
nobody signs in to anything else.

## What they need

Blender, Godot and Nextcloud (draum's, Inline UI's, Office's and skap's READMEs say what they need):

- Pithagoras 0.3.0 or later. (Nextcloud also needs a Nextcloud of your own and an app password for it; its README says
  what else.)
- [Docker for extensions](https://thecodacus.github.io/pithagoras/guide/docker) (`pithagoras-docker` 1.3.0 or later).
  It ships with the portal but is not on by default; installing one of these extensions from npm brings it along.
- A Linux host with Docker Engine 28.0 or later that the portal can reach. For the GPU, an NVIDIA card and the NVIDIA
  Container Toolkit. Without one, Blender renders on the CPU, and Godot opens Compatibility projects with Mesa's
  software OpenGL but cannot render Forward+ projects.
- For Godot, the portal over HTTPS or opened as `http://localhost`: the editor's stream decodes with WebCodecs, which
  browsers give only a secure context. Over plain HTTP on another name the panel says so; the Pithagoras guide's
  [HTTPS section](https://thecodacus.github.io/pithagoras/guide/deploying#https) shows how to turn it on
  (`PORTAL_TLS_CERT` and `PORTAL_TLS_KEY`).

Blender's and Godot's servers each run on a network of its own that has no way out: code the agent runs in Blender or Godot reaches neither
the host, its loopback, the local network nor the internet. The portal reaches the server through Docker for
extensions: for a portal on the host's network (both of Pithagoras' Compose files), through a small forwarder
container that publishes the server's port on 127.0.0.1; for a portal in a container on a network of its own, by
putting that container on the server's network. Each extension's README says more under Security.

Office's Document Server is on a network of its own in the same way. It runs OnlyOffice's own image, which the portal
pulls (it is not built here or tagged with the package's version), and it also has to reach the portal (to fetch a
document and report a save), which such a network has no way to: a small relay container of Office's own on that
network is its way in, and its way back runs over the way in, held open from the portal's side. The agents edit the
documents in a headless Chromium of Office's own on that network, beside the people in them. Office's README says
more under Security.

Nextcloud's containers run the other way: they must reach the person's own Nextcloud across the machine's usual
networking, which an isolated network cannot do. So each stands on the portal's own loopback (Docker for extensions'
shared network) and serves its /mcp endpoint on 127.0.0.1 of that loopback, one port per instance (8000 and up). For a
portal in a container on a network of its own that loopback is the container's; for a portal on the host's network (both
of Pithagoras' Compose files) it is the machine's, and every local process can reach the endpoint, which checks nobody.
Nextcloud's README says what the extension does about it, under Security.

## Installing

In the portal, Settings → Extensions → Discover → **Install by name**: `npm:@pithagoras/blender`,
`npm:@pithagoras/draum`, `npm:@pithagoras/godot`, `npm:@pithagoras/inline-ui`, `npm:@pithagoras/nextcloud`,
`npm:@pithagoras/office` or `npm:@pithagoras/skap`. For
Blender and Godot, then open Settings → Blender (or Godot) and press **Install**: the extension picks a card,
downloads its image (`ghcr.io/prometheion/pithagoras-blender` or `ghcr.io/prometheion/pithagoras-godot`, tagged with
the package's version), makes a volume for the projects and starts the container. For Nextcloud, open Settings →
Nextcloud and save your first instance — its name, host, user and an app password: its container starts at once,
and the extension pulls the image it runs (`ghcr.io/cbcoutinho/nextcloud-mcp-server`) once, shared by all
instances. For Office, open Settings → Office and press **Start
container**: it switches Office on, pulls OnlyOffice's own Document Server image (`onlyoffice/documentserver`) and the
agents' editor's (`chromedp/headless-shell`) at once, and starts the Document Server. For skap, open Settings → skap and
press **Install**: it installs skap, a headless Chromium and the libraries it needs into a folder every agent can read,
and puts `skap` on PATH. For draum, install skap's extension first, then press **Install** on Settings → draum, which
installs skap's runtime too where it is not there yet.

For development, build the repository (below) and install an extension's folder by its path on the portal's machine,
for example `/path/to/pithagoras-extensions/blender`. Installed from a folder, an extension does not bring Docker for
extensions along; it waits until that is installed and on.

## Building

An extension here is built like any Pithagoras extension, against
[`@pithagoras/extension-api`](https://github.com/thecodacus/pithagoras/tree/main/packages/extension-api). See the
Pithagoras docs on extensions for the browser half, the server half and the slots they can fill.

The extensions are npm workspaces of this repository:

```sh
npm ci                     # what every extension is built and tested with
npm run build              # each extension's browser and server halves
npx playwright install chromium firefox   # once: Inline UI's card is tested in both
npm test                   # the unit tests, with Docker, the portal and the server faked
./scripts/pithagoras.sh    # Pithagoras at the extension API's version (or PITHAGORAS_REF), into .pithagoras/
PITHAGORAS_DIR=$PWD/.pithagoras npm run test:portal   # the portal-tier tests
```

`shared/` holds the server-half modules both extensions use (Docker for extensions' types, settings, a container's
lifecycle, the GPU probe, an MCP client, the tool relay and the proxy; for skap and draum, the folder every agent
reads, the command on PATH, the install's state and what skap gives draum). A build bundles what an extension imports of
it into its server half's one file, so a published package needs nothing beside it.

A release is a tag, `blender-v<version>`, `draum-v<version>`, `godot-v<version>`, `inline-ui-v<version>`,
`nextcloud-v<version>`, `office-v<version>` or `skap-v<version>`, matching the version in that extension's
`package.json`. Merging a pull request that changes that version releases it: the extension's release workflow
(`.github/workflows/blender-release.yml`, `draum-release.yml`, `godot-release.yml`, `inline-ui-release.yml`,
`nextcloud-release.yml`, `office-release.yml` or `skap-release.yml`) runs on the push to main, puts the tag on the
merged commit and pushes it, and a push to main whose version already has its tag releases nothing. A tag pushed by
hand still makes a release. For Blender and Godot the workflow builds and smoke-tests the image, pushes it to GHCR
and makes a GitHub release with the sources that go with the image; for draum, Inline UI, Nextcloud, Office and skap,
which have no image of their own, it builds and tests the package and makes the GitHub release. Each then publishes the package to npm under the
`@pithagoras` scope, through npm's trusted publishing for that workflow, with no token. The first version of a package
is published by hand, as only a package that is there can be given a trusted publisher; the workflow's header says how.
If the repository or the organization is given a tag ruleset that limits who may create `*-v*` tags, github-actions[bot]
(the GitHub Actions app) has to be on its bypass list, or the workflow's push of the tag is refused. Each extension's
README says how to build its image by hand.

## Licences

Apache-2.0 ([LICENSE](LICENSE)), with two exceptions:

- `blender/server/server.py`, which runs inside Blender and is GPL-3.0-or-later
  ([blender/server/LICENSE](blender/server/LICENSE)).
- The files in `godot/pages/stream/` other than `__gs_shim.js`. They are Selkies 2.1.0's web client, copied
  unchanged, and are MPL-2.0 ([godot/pages/stream/LICENSE](godot/pages/stream/LICENSE)). The `@pithagoras/godot`
  package ships them.

Each extension's README and NOTICE say under which licences what its image redistributes is, and where their sources
are. Office's server half bundles jszip (MIT or GPL-3.0-or-later, used under the MIT licence), and Nextcloud's browser
half the Lucide icons it uses from react-icons (MIT; the icons ISC); each README and NOTICE says more.
