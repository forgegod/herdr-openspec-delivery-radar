import { div } from "gpui-kit";
import { checking, openOverlay, settings, window } from "herdr";
import { readLocal } from "./store.js";

const preferenceKey = host => "delivery.preferences." + JSON.stringify(host);
const cleanText = value => typeof value === "string" && !/[\0\r\n]/.test(value) ? value.trim() : "";

export function deliveryPreferences(value = {}) {
  const filter = cleanText(value.filter);
  return {
    roots: Array.isArray(value.roots) ? [...new Set(value.roots.map(cleanText).filter(Boolean))] : [],
    filter: filter && filter.length <= 256 && !/[\\/]/.test(filter) ? filter : "*-delivery-wiki",
    maxDepth: Number.isInteger(value.maxDepth) && value.maxDepth >= 0 && value.maxDepth <= 64 ? value.maxDepth : 3,
    cliPath: cleanText(value.cliPath) || "delivery-wiki",
    collapsed: value.collapsed === true,
  };
}

export function loadDelivery(host) {
  return deliveryPreferences(readLocal(preferenceKey(host), {}));
}

export function saveDelivery(host, value) {
  const prefs = deliveryPreferences(value);
  localStorage.setItem(preferenceKey(host), JSON.stringify(prefs));
  return prefs;
}

export function deliveryButton(id, label, click) {
  return div().id(id).role("button").accessibility_label(label).cursor_pointer().flex_none()
    .px(4).on_click(click).child(label);
}

export function localWSL(host) {
  return host === null && window()?.platform === "windows" && Boolean(settings()?.wsl);
}

export function pathProblem(host, path) {
  if (!cleanText(path)) return "Enter a folder path on one line.";
  if (localWSL(host) && /^(?:[a-z]:|[\\/]{2})/i.test(path.trim()))
    return "Use a Linux mount path such as /mnt/c/work inside WSL.";
}

export function settingsProblem(host, prefs) {
  if (!Array.isArray(prefs?.roots)) return ["root", "Enter a list of folders."];
  for (const root of prefs.roots) {
    const error = pathProblem(host, root);
    if (error) return ["root", error];
  }
  const filter = cleanText(prefs.filter);
  if (!filter || filter.length > 256 || /[\\/]/.test(filter))
    return ["filter", "Enter a name pattern of 1–256 characters without slashes."];
  if (!Number.isInteger(prefs.maxDepth) || prefs.maxDepth < 0 || prefs.maxDepth > 64)
    return ["maxDepth", "Enter a whole number from 0 to 64."];
  const cli = cleanText(prefs.cliPath);
  const pathError = cli && pathProblem(host, cli);
  if (pathError) return ["cliPath", pathError];
  if (!cli || /^-|\s--?[A-Za-z][\w-]*(?:[=\s].*)?$/.test(cli) || (/\s/.test(cli) && !/^(?:[a-z]:[\\/]|[\\/])/i.test(cli)))
    return ["cliPath", "Enter the command or its full path without arguments."];
}

function machineStatus(state) {
  if (!state.online) return "Offline";
  if (state.busy) return "Checking for wikis…";
  if (state.error) return state.error.split(/[\r\n]/)[0];
  if (!state.snapshot) return state.prefs.roots.length ? "Not checked yet" : "No folders selected";
  const count = state.snapshot.wikis.length;
  const minutes = Math.max(0, Math.floor((Date.now() - state.snapshot.received_at_ms) / 60000));
  return count + (count === 1 ? " wiki" : " wikis") + " · Updated " + (minutes ? minutes + " min ago" : "just now");
}

export function openSettings(view, host, cx) {
  if (checking()) return;
  view.clearBody();
  const hosts = [...view.delivery.hosts.values()].map(state => ({
    host: state.host, prefs: deliveryPreferences(state.prefs), online: state.online, status: machineStatus(state),
  }));
  openOverlay({ mod: "delivery-radar", kind: "dialog", frame: "none", width: 480,
    props: { cockpitSettings: { host, hosts, cockpit: { ...view.cockpit } } } });
  cx.notify();
}
