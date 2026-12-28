// A space's mark, as T3 Code's sidebar draws a project (ProjectFavicon): the project's own icon when it has
// one, else a monogram tinted with a color its name picks.
import { image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, machines, window, exec, readTextFile, appHome, settings, shared, setShared, spaces, panes, run } from "herdr";
import { Buffer } from "buffer";
import { createHash } from "crypto";
import * as fs from "fs/promises";
import { KEY } from "./store.js";
import { alpha } from "./color.js";
import { prepareSpace } from "./space-arrival.js";

// T3's project colors in its order, each as Tailwind's 400 (dark themes) and 600 (light).
const PALETTE = [
  ["#9ca3af", "#4b5563"], ["#f87171", "#dc2626"], ["#fb923c", "#ea580c"], ["#fbbf24", "#d97706"],
  ["#facc15", "#ca8a04"], ["#a3e635", "#65a30d"], ["#4ade80", "#16a34a"], ["#34d399", "#059669"],
  ["#2dd4bf", "#0d9488"], ["#22d3ee", "#0891b2"], ["#38bdf8", "#0284c7"], ["#60a5fa", "#2563eb"],
  ["#818cf8", "#4f46e5"], ["#a78bfa", "#7c3aed"], ["#c084fc", "#9333ea"], ["#e879f9", "#c026d3"],
  ["#f472b6", "#db2777"], ["#fb7185", "#e11d48"],
];

// The name's first letter or digit, capitalized: one glyph, where T3 spells two (a CJK pair only fits
// squeezed). A name without letters or digits (home's "~") spells nothing.
function monogram(name) {
  const first = name.normalize("NFKC").match(/[\p{L}\p{N}]/u)?.[0];
  return first ? [...first.toUpperCase()][0] : "";
}

// As T3: the name, folded, hashed into the palette, so a name has one color everywhere.
export function monogramColor(name, dark) {
  const seed = name.normalize("NFKC").trim().toLocaleLowerCase("en-US") || "project";
  let i = 0;
  for (const g of seed) i = (i * 31 + g.codePointAt(0)) % PALETTE.length;
  return PALETTE[i][dark ? 0 : 1];
}

function isDark(t) {
  const hex = /^#([0-9a-f]{6})/i.exec(t.background ?? "");
  if (!hex) return true;
  const n = parseInt(hex[1], 16);
  return (n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 128;
}

// Each list panes() gave, indexed once, as a draw asks about every space (tree.js byParent): each tab's first pane with a
// folder, and what every mark of that draw reads alike, the known icons and the letters' font. Herdr gives a new list each
// call, so a list never outlives its draw.
const draws = new WeakMap();
function drawOf(ps) {
  let d = draws.get(ps);
  if (!d) {
    d = { first: new Map(), icons: undefined, font: undefined };
    let i = 0;
    for (const p of ps) { if (p.cwd && !d.first.has(p.tab)) d.first.set(p.tab, { i, cwd: p.cwd }); i++; }
    draws.set(ps, d);
  }
  return d;
}

// `ps`: panes(), read once by the caller's draw (each read copies every pane). `follow`: drawn beside a mod that keeps looking
// (t3-spaces, delivery-radar), so it asks only where no one has answered yet.
export function projectMark(mod, s, size, t, ps, follow) {
  const icon = s && projectIcon(s, ps, follow);
  if (icon) return image(icon).size(size).flex_none().rounded(size / 4);
  const text = monogram(s?.name ?? "");
  // Nothing to spell: T3's plain folder.
  if (!text) return h_flex().size(size).flex_none().items_center().justify_center()
    .child(svg(`${mod}/icons/folder.svg`).size(size).text_color(t.dim));
  const color = monogramColor(s.name, isDark(t));
  // As T3's ProjectMonogram.
  return h_flex().size(size).flex_none().rounded(size / 4).bg(alpha(color, "24")).items_center().justify_center()
    .font_family(fontOf(ps)).font_bold().text_size(size * 8.25 / 16).text_color(color)
    .child(text);
}

// T3's well-known places (ProjectFaviconResolver), less the .icns ones an image here can't be; frontend/public is ours,
// not T3's.
const PLACES = ["favicon.svg", "favicon.ico", "favicon.png", "public/favicon.svg", "public/favicon.ico", "public/favicon.png",
  "web/public/favicon.svg", "web/public/favicon.ico", "web/public/favicon.png", "app/favicon.ico", "app/favicon.png",
  "app/icon.svg", "app/icon.png", "app/icon.ico", "src/favicon.ico", "src/favicon.svg", "src/app/favicon.ico", "src/app/icon.svg",
  "src/app/icon.png", "assets/icon.svg", "assets/icon.png", "assets/logo.svg", "assets/logo.png", ".idea/icon.svg",
  "frontend/public/favicon.svg", "frontend/public/favicon.ico", "frontend/public/favicon.png"];
// Then the pages that may link one.
const PAGES = ["index.html", "public/index.html", "app/routes/__root.tsx", "src/routes/__root.tsx", "app/root.tsx", "src/root.tsx",
  "src/index.html", "web/index.html"];
// Last, below what a page links: Flutter's default.
const FLUTTER_ICON = "web/favicon.png";

const ICON_EXTS = new Set([".svg", ".png", ".ico", ".jpg", ".jpeg", ".webp", ".gif"]);

// As T3: an HTML <link rel="icon" href>, else a route's { rel: "icon", href }.
function linkedIcon(source) {
  const html = /<link\b(?=[^>]*\brel=["'](?:icon|shortcut icon)["'])(?=[^>]*\bhref=["']([^"'?#]+))[^>]*>/i.exec(source);
  if (html) return html[1];
  for (const run of source.split("}")) {
    if (!/\brel\s*:\s*["'](?:icon|shortcut icon)["']/i.test(run)) continue;
    const href = /\bhref\s*:\s*["']([^"'?#]+)/i.exec(run);
    if (href) return href[1];
  }
  return null;
}

// Each folder's project top (its repo's, as T3's project root, else the folder) and the first well-known place there,
// NUL-separated: one command for all of them, as each command Herdr starts forks its whole process.
const ICON_SCAN = `for d; do top=$(cd "$d" 2>/dev/null && git --no-optional-locks -c core.fsmonitor=false rev-parse --show-toplevel 2>/dev/null)
  [ -n "$top" ] || top=$d; hit=
  for f in ${PLACES.join(" ")}; do [ -f "$top/$f" ] && { hit=$f; break; }; done
  last=; [ -f "$top/${FLUTTER_ICON}" ] && last=${FLUTTER_ICON}
  printf '%s\\0%s\\0%s\\0' "$top" "$hit" "$last"; done`;

// A missing tool applies only to its execution target. Transport failures retry
// on the usual icon refresh schedule. Never infer a missing shell from a bad cwd.
const missingTools = new Set();
async function shell(on, script, args, cwd) {
  if (missingTools.has(on)) throw new Error("Icon tools unavailable");
  let result;
  try {
    result = await exec("sh", ["-c", script, "sh", ...args], { on, cwd });
  } catch (error) {
    const message = String(error);
    if ((!cwd && (error?.code === "ENOENT" || /ENOENT|no such file or directory/i.test(message))) ||
        /\bsh\b.*(?:not found|not installed)|unsupported (?:api|exec)|exec is not a function/i.test(message)) {
      missingTools.add(on);
    }
    throw error;
  }
  if (result.code === 127 || (result.code !== 0 && /\b(sh|base64): (command )?not found/i.test(result.stderr))) missingTools.add(on);
  if (result.code !== 0) throw new Error(result.stderr || "Icon probe failed");
  return result.stdout;
}

async function shellIcons(on, dirs) {
  if (missingTools.has(on)) return [];
  const out = (await shell(on, ICON_SCAN, dirs)).split("\0");
  if (out.length !== 3 * dirs.length + 1) return [];
  return Promise.all(dirs.map((_, i) => {
    const [root, hit, fallback] = out.slice(i * 3, i * 3 + 3);
    const first = paths => shell(on, 'for f; do [ -f "$f" ] && { printf %s "$f"; exit; }; done; exit 0', paths, root);
    const read = async file => Buffer.from((await shell(on, 'base64 < "$1"', [file], root)).replace(/\s+/g, ""), "base64");
    return finishLook(on, root, hit, fallback, first, read).catch(() => undefined);
  }));
}

const slashes = path => path.replace(/\\/g, "/");
async function localIcon(cwd) {
  let top = cwd;
  try {
    const git = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: null });
    if (git.code === 0 && git.stdout.trim()) top = git.stdout.trim();
  } catch {} // Git is optional.
  const root = slashes(top).replace(/\/+$/, "");
  const first = async paths => {
    for (const file of paths) if (await fs.exists(root + "/" + file)) return file;
    return null;
  };
  const read = async file => Buffer.from(await fs.readFile(root + "/" + file));
  return finishLook(null, root, await first(PLACES), null, first, read);
}

// null means a completed search with no icon. undefined leaves the cache intact.
async function lookUpAll(on, dirs) {
  const windows = window()?.platform === "windows";
  if (on != null || (windows && settings()?.wsl)) return shellIcons(on, dirs);
  const rejected = [];
  const icons = await Promise.all(dirs.map((dir, i) => localIcon(dir).catch(() => {
    rejected.push(i);
    return undefined;
  })));
  if (!windows && rejected.length) {
    const fallback = await shellIcons(on, rejected.map(i => dirs[i])).catch(() => []);
    rejected.forEach((i, j) => { icons[i] = fallback[j] ?? undefined; });
  }
  return icons;
}

async function finishLook(on, root, hit, fallback, first, read) {
  for (const page of PAGES) {
    if (hit) break;
    let source;
    try {
      source = await readTextFile(root + "/" + page, { on });
    } catch (error) {
      // Let local probes retry via sh. A known Flutter icon survives unreadable pages.
      if (!fallback) throw error;
      continue;
    }
    const link = slashes(linkedIcon(source ?? "") ?? "");
    const href = link.replace(/^\//, "");
    if (!href || link.startsWith("//") || /^[a-z]:/i.test(href) || href.split("/").includes("..")) continue;
    // A page in a subfolder is a Vite root, as T3 has it: a relative href is in that folder, an absolute one in its public/.
    const dir = page.endsWith(".html") && page.includes("/") ? page.slice(0, page.lastIndexOf("/")) : null;
    hit = await first([`public/${href}`, href, ...(dir ? [link.startsWith("/") ? `${dir}/public/${href}` : `${dir}/${href}`] : [])]);
  }
  hit ||= fallback ?? await first([FLUTTER_ICON]);
  if (!hit) return null;
  const dot = hit.lastIndexOf(".");
  const ext = dot > hit.lastIndexOf("/") ? hit.slice(dot).toLowerCase() : "";
  if (!ICON_EXTS.has(ext)) return null;
  const bytes = await read(hit);
  // A local cache failure cannot be fixed by retrying the source through sh.
  return cacheIcon(bytes, ext).catch(() => undefined);
}

async function cacheIcon(bytes, ext) {
  // Named by its content: a changed icon is a new file, so nothing keeps showing the old one.
  const name = `cache/t3-icons/${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}${ext}`;
  if (!(await fs.exists(`${appHome()}/${name}`))) {
    await fs.mkdir(`${appHome()}/cache/t3-icons`, { recursive: true });
    await fs.writeFile(`${appHome()}/${name}`, bytes);
  }
  return name;
}

// Where a space is now, as t3-spaces has it: its first terminal's live folder, else where it was made.
export function placeOf(s, ps) {
  if (!ps) return s.folder;
  const { first } = drawOf(ps);
  let hit;
  for (const c of s.tabs ?? []) { const f = first.get(c.id); if (f && (!hit || f.i < hit.i)) hit = f; }
  return hit?.cwd || s.folder;
}

// A terminal tab where the space is now, as its mark and folder say: Herdr's tab.new alone starts where the space was made.
export const newTab = (s) => {
  prepareSpace(s.id);
  return run("tab.new", { space: s.id, folder: placeOf(s, panes()) });
};

// Shared KEY.spaceIcons: [machine, folder] -> the copy's path or null, so every mod shows what one found.
// shortcut: folders with an icon that no space uses any more stay listed; prune them if the list ever grows noticeably.
const looked = () => (globalThis.deliveryRadarProjectLooked ??= new Map()); // [machine, folder] -> when any copy last looked
const lastIcon = new Map(); // space -> its icon where it last had an answer
const iconKey = (s, ps) => JSON.stringify([s.machine ?? null, placeOf(s, ps)]);
const iconsOf = (ps) => (ps ? drawOf(ps).icons ??= shared(KEY.spaceIcons) ?? {} : shared(KEY.spaceIcons) ?? {});
const fontOf = (ps) => (ps ? drawOf(ps).font ??= settings()?.font_family ?? "JetBrains Mono" : settings()?.font_family ?? "JetBrains Mono");
function projectIcon(s, ps, follow) {
  const folder = placeOf(s, ps);
  if (!folder) return null;
  const key = iconKey(s, ps), icons = iconsOf(ps), known = icons[key] ?? null;
  if (checking()) return known;
  const seen = looked();
  if (s.machine != null) {
    const machine = machines().find(m => m.name === s.machine);
    if (machine && machine.layout !== "ready") {
      missingTools.delete(s.machine);
      seen.delete(key);
      return known;
    }
  }
  // As T3's cache: a missing icon is looked for again sooner than a found one.
  const stale = !seen.has(key) || Date.now() - seen.get(key) > (known ? 600000 : 60000);
  if (stale && !(follow && key in icons)) {
    seen.set(key, Date.now());
    lookLater(s.machine ?? null, key, folder);
  }
  // Until a place new to it answers (a cd), the space keeps the icon it had, not a flash of its letter.
  if (!(key in icons)) return lastIcon.get(s.id) ?? null;
  lastIcon.set(s.id, known);
  return known;
}

// machine -> key -> folder, due since its last scan. One scan at a time on each machine; what comes due meanwhile waits for it.
const iconsDue = new Map(), iconScans = new Set();
function lookLater(on, key, folder) {
  if (!iconsDue.has(on)) iconsDue.set(on, new Map());
  iconsDue.get(on).set(key, folder);
  if (iconScans.has(on)) return;
  iconScans.add(on);
  // After the draw, so the scan takes every place it found due.
  Promise.resolve().then(() => scanIcons(on));
}

async function scanIcons(on) {
  const batch = [...iconsDue.get(on)];
  iconsDue.delete(on);
  try {
    const found = await lookUpAll(on, batch.map(([, folder]) => folder));
    publishIcons(batch.map(([key], i) => [key, found[i]]).filter(([, icon]) => icon !== undefined));
  } catch {} // Keep the previous answer through transport or tool failures.
  if (iconsDue.has(on)) scanIcons(on);
  else iconScans.delete(on);
}

function publishIcons(found) {
  const all = shared(KEY.spaceIcons) ?? {};
  if (found.every(([key, icon]) => all[key] === icon)) return;
  // Each folder a terminal passes through would otherwise stay listed as having none.
  const ps = panes(), used = new Set(spaces().map((x) => iconKey(x, ps)));
  setShared(KEY.spaceIcons, { ...Object.fromEntries(Object.entries(all).filter(([k, icon]) => icon || used.has(k))), ...Object.fromEntries(found) });
}
