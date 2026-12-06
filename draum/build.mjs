/**
 * Builds the draum extension: its browser half (src/client.tsx) into web/, with the Tailwind utilities its Settings page
 * uses made into its own stylesheet from the portal's preset, and its server half (src/server.ts) into server.js, with
 * the repository's shared server modules (../shared) bundled into it. What it makes is not kept in git; `npm pack` and
 * `npm publish` build first (prepack).
 */
import { buildExtension } from "@pithagoras/extension-api/build";

await buildExtension({ dir: import.meta.dirname, tailwind: true, server: "src/server.ts" });
console.log("@pithagoras/draum: built web/ and server.js");
