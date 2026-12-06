/**
 * The skill each chat's agent is given once skap's runtime is installed: skap's own guide for agents
 * (`templates/AGENTS.md` in the installed skap, the same text `skap init` writes into a folder's AGENTS.md), under a
 * skill's frontmatter, and what is different in the portal: where `skap` is, and how the person watches the viewer.
 */

export const SKILL_DESCRIPTION =
  "Make 3D game assets as plain three.js files (<name>.asset.js) with skap: write and edit them with your file tools, then render, check, animate and export them (GLB, STL, a JS module) with the skap CLI, and start its live viewer for the person. Use when asked for a 3D model, prop, character, vehicle or other game asset, or in a folder with *.asset.js files.";

/** What the agent is told of skap in the portal, after skap's own guide. */
export const IN_THE_PORTAL = `## skap in this portal

- \`skap\` is on your PATH. It renders in a headless Chromium on the CPU: a cold command takes a few seconds, and big
  sizes take longer.
- The viewer is for the person, so start it only when they want to watch or when you want them to look. Start it as a
  background job from the chat's folder and leave it running:

  \`\`\`bash
  mkdir -p .skap
  skap view <asset or folder> > .skap/view.log 2>&1 & echo $!
  sleep 3; head -n 2 .skap/view.log
  \`\`\`

  Keep \`skap view\` on a line of its own, as here: then \`$!\` is the viewer itself, which \`kill\` stops. The first
  line it prints names its address, \`http://127.0.0.1:3080/\` or the next free port. If you have browser
  tools, open that address in the browser so the person sees the viewer in the Browser panel; otherwise tell them the
  address to open there. It reloads on every save, and while it runs your skap commands on files below its folder use
  its warm renderer. It listens on this machine only.
- Stop it with \`kill <pid>\` (the number \`echo $!\` printed) when the person is done, or from the Background tab.
- The person's slider values and notes land beside the asset (\`<asset>.params.json\`, \`<asset>.feedback.md\`): read
  them with \`skap feedback <asset>\`.
`;

/** SKILL.md, from skap's guide (`guide`) for skap `version`. */
export function skillText(guide: string, version: string): string {
  return ["---", "name: skap", `description: ${JSON.stringify(SKILL_DESCRIPTION)}`, "---", `<!-- made by @pithagoras/skap from skap ${version}'s templates/AGENTS.md -->`, "", guide.trimEnd(), "", IN_THE_PORTAL].join("\n");
}
