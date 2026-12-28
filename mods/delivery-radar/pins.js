// The shared list owns membership and order. The terminal label survives restarts.
import { checking, shared, setShared, terminals } from "herdr";
import { KEY } from "./store.js";
import { writeLabel } from "./labels.js";

const LABEL = "herdr.pinned";
const imported = new Set(), pendingPins = new Map(), refusedPins = new Map();
let observed = [];
const revisions = new Map();
export const pinRevision = address => revisions.get(address) ?? 0;

function observe(list) {
  const previous = new Set(observed), next = new Set(list);
  for (const address of new Set([...previous, ...next])) {
    if (previous.has(address) !== next.has(address)) revisions.set(address, pinRevision(address) + 1);
  }
  observed = [...list];
}
export const pinList = () => shared(KEY.pins) ?? [];

function publishPins(list) {
  observe(list);
  setShared(KEY.pins, list);
}

// Insert before the next surviving neighbour, preserving pins made since.
function restored(before, took) {
  const current = [...pinList()];
  for (const p of before) {
    if (!took.includes(p) || current.includes(p)) continue;
    const next = before.slice(before.indexOf(p) + 1).find(q => current.includes(q));
    current.splice(next ? current.indexOf(next) : current.length, 0, p);
  }
  return current;
}

// A pending intent lasts until the core echoes it. If writes overlap, repeat
// the last intent once all replies arrive, regardless of completion order.
function mirrorPin(k, on, before, explicit) {
  const address = k.address, prior = pendingPins.get(address);
  if (checking()) return;
  if (explicit) refusedPins.delete(address);
  else if (prior?.intent.on === on || Date.now() - (refusedPins.get(address) ?? -Infinity) < 60000) return;
  const slot = prior ?? { out: 0 };
  const intent = { on, before };
  slot.overlap = slot.out > 0;
  slot.out++;
  slot.intent = intent;
  pendingPins.set(address, slot);
  writeLabel(address, LABEL, on ? "1" : "", true).then(ok => {
    // Pruning invalidates the slot, even if a new terminal reuses the address.
    if (pendingPins.get(address) !== slot) return;
    slot.out--;
    if (slot.intent === intent && !ok && pinList().includes(address) === on) {
      refusedPins.set(address, Date.now());
      const live = terminals().some(t => t.address === address && t.state === "live");
      if (live && before.includes(address) !== on) {
        publishPins(on ? pinList().filter(p => p !== address) : restored(before, [address]));
      }
      pendingPins.delete(address);
      return;
    }
    if (slot.out) return;
    const latest = slot.intent;
    if (pinList().includes(address) !== latest.on) pendingPins.delete(address);
    else if (slot.overlap) {
      pendingPins.delete(address);
      mirrorPin(k, latest.on, latest.before, false);
    }
  });
}

export function setPinned(list) {
  const before = pinList();
  if (list.join("\n") === before.join("\n")) return;
  publishPins(list);
  for (const k of terminals()) {
    if (k.state !== "live") continue;
    const on = list.includes(k.address);
    if (before.includes(k.address) !== on) mirrorPin(k, on, before, true);
  }
}

export function pin(address, clearSnooze = null, order = null) {
  const pins = pinList();
  if (order) setPinned(order);
  else if (!pins.includes(address)) setPinned([address, ...pins]);
  if (clearSnooze) clearSnooze();
  else if (terminals().find(k => k.address === address)?.labels?.snoozed) writeLabel(address, "snoozed", "");
}

export function unpin(addresses) {
  const pins = pinList(), gone = pins.filter(p => !addresses.includes(p));
  if (gone.length !== pins.length) setPinned(gone);
}

export function putBack(before, took) {
  const current = restored(before, took);
  if (current.length !== pinList().length) setPinned(current);
}

// Only prune machines that have reported. Ended terminals have no labels to clear.
export function prunePins(all) {
  const machine = addr => addr.includes("/") ? addr.split("/")[0] : "";
  const heard = new Set(all.map(k => machine(k.address)));
  const live = all.filter(k => k.state === "live"), addresses = new Set(live.map(k => k.address));
  const pins = pinList(), before = observed;
  const kept = [...new Set(pins.filter(p => !heard.has(machine(p)) || addresses.has(p)))];
  for (const map of [pendingPins, refusedPins, revisions]) {
    for (const p of map.keys()) if (heard.has(machine(p)) && !addresses.has(p)) map.delete(p);
  }
  for (const k of live) {
    if (!imported.has(machine(k.address)) && k.labels?.[LABEL] === "1" && !kept.includes(k.address)) kept.push(k.address);
  }
  for (const m of heard) imported.add(m);
  if (kept.join("\n") !== pins.join("\n")) publishPins(kept);
  else observe(kept);
  for (const k of live) {
    const p = k.address, on = kept.includes(p), job = pendingPins.get(p);
    const matches = (k.labels?.[LABEL] === "1") === on;
    if (job?.intent.on === on && matches && !job.out) pendingPins.delete(p);
    if (!matches || (job && job.intent.on !== on) || (before.includes(p) && !on)) mirrorPin(k, on, before, false);
  }
  return kept;
}
