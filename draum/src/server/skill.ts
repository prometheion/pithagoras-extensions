import { readFileSync } from "node:fs";
import { writeWhole } from "../../../shared/agent-files";

/**
 * The skill each chat's agent is given once draum is installed: draum's own (`draum skill --install`, SKILL.md and a
 * reference for each part of the engine, skap's guide among them), with what is different in the portal after it:
 * where `draum` is, and how the person watches the studio.
 */

export const IN_THE_PORTAL = `## draum in this portal

- \`draum\` is on your PATH, and so is \`skap\` for the game's 3D assets. Both run the game and render in a headless
  Chromium on the CPU: a cold command takes a few seconds.
- The studio is for the person, so start it when they want to play, watch or edit, or when you want them to look.
  Start it as a background job from the chat's folder and leave it running:

  \`\`\`bash
  mkdir -p .draum
  draum dev <game folder> > .draum/dev.log 2>&1 & echo $!
  sleep 3; head -n 2 .draum/dev.log
  \`\`\`

  Keep \`draum dev\` on a line of its own, as here: then \`$!\` is the studio itself, which \`kill\` stops. The first
  line it prints names its address, \`http://127.0.0.1:3090/\` or the next free port. If you have browser
  tools, open that address in the browser so the person sees the studio in the Browser panel; otherwise tell them the
  address to open there. While it runs, your draum commands on that game use its warm renderer, and the person's edits
  in the studio land in the same files you edit: read a file again before you change it. It listens on this machine
  only.
- Stop it with \`kill <pid>\` (the number \`echo $!\` printed) when the person is done, or from the Background tab.
`;

/** Adds what is different in the portal to the SKILL.md draum wrote. */
export function addPortalPart(skillFile: string): void {
  writeWhole(skillFile, `${readFileSync(skillFile, "utf8").trimEnd()}\n\n${IN_THE_PORTAL}`, 0o644);
}
