/**
 * The system libraries and fonts Chromium's headless shell needs, which the portal's image (node:22-slim) does not
 * have. They are not installed into the system: their Debian packages are downloaded with apt into a folder of the
 * extension's own and unpacked (`dpkg-deb -x`) into the agents' folder, and the shell finds them through
 * LD_LIBRARY_PATH and FONTCONFIG_FILE. The packages are Playwright's own list for the system (the table its
 * `install-deps` uses), read from the installed playwright-core, so they follow its version.
 */

/** The system, as /etc/os-release says it. */
export interface OsRelease {
  id: string;
  versionId: string;
  pretty: string;
}

export function osRelease(text: string): OsRelease {
  const value = (key: string) => {
    const said = new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? "";
    return said.replace(/^(["'])(.*)\1$/, "$2");
  };
  return { id: value("ID"), versionId: value("VERSION_ID"), pretty: value("PRETTY_NAME") || `${value("ID")} ${value("VERSION_ID")}` };
}

/**
 * Playwright's name for the system in its table: `debian12-x64`, `ubuntu24.04-x64`. The table lists x64 only; the
 * packages are named the same on arm64.
 */
export const platformKey = (os: OsRelease) => `${os.id}${os.versionId}-x64`;

/** The packages Playwright lists for Chromium on `key`, from its bundle (`lib/coreBundle.js` in playwright-core). */
export function chromiumPackages(bundle: string, key: string): string[] {
  const at = bundle.indexOf(`"${key}": {`);
  if (at < 0) throw new Error(`Playwright has no list of Chromium's libraries for ${key}: skap's runtime needs a Debian or Ubuntu release that this Playwright supports`);
  const list = /chromium:\s*\[([^\]]*)\]/.exec(bundle.slice(at, at + 20_000));
  if (!list) throw new Error(`Playwright's table for ${key} has no list for Chromium`);
  return JSON.parse(`[${list[1]}]`) as string[];
}

/** What the shell needs beside Playwright's list for it to draw text: fontconfig, and fonts for Latin, symbols and emoji. */
export const FONT_PACKAGES = ["libfontconfig1", "libfreetype6", "fonts-liberation", "fonts-freefont-ttf", "fonts-noto-color-emoji"];

/** The folder name of the system's libraries for this processor (Debian's multiarch). */
export function multiarch(arch: string = process.arch): string {
  const triplet = ({ x64: "x86_64-linux-gnu", arm64: "aarch64-linux-gnu" } as Record<string, string>)[arch];
  if (!triplet) throw new Error(`skap's runtime is for x64 and arm64 Linux, not ${arch}`);
  return triplet;
}

/**
 * fontconfig's configuration for the unpacked fonts, and the system's own. Its cache goes in the HOME of whoever runs
 * the shell (an agent's own), as fontconfig puts it by default.
 */
export function fontsConf(root: string): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    "<fontconfig>",
    `  <dir>${escape(root)}/usr/share/fonts</dir>`,
    "  <dir>/usr/share/fonts</dir>",
    '  <cachedir prefix="xdg">fontconfig</cachedir>',
    "</fontconfig>",
    "",
  ].join("\n");
}
