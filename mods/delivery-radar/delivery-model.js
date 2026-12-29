import { run } from "herdr";
import { intakeFields } from "./delivery-client.js";
import { focusAgent } from "./zoom.js";
import { prepareSpace } from "./space-arrival.js";

export function wikiName(wiki) {
  return wiki.alias.split(/[\\/]/).filter(Boolean).pop() || wiki.alias;
}

export function deliveryIssue(d) {
  if (d.project === null) return true;
  if (d.severity != null && (typeof d.severity !== "string" || d.severity.trim().toLowerCase() !== "info")) return true;
  // Legacy missing/invalid and missing/oversized reports cannot establish absence.
  if (d.field === "bus" && d.reason === "Other bus target") return false;
  return !(d.field === "train" && d.reason === "handover-without-grant");
}

function deliveryEvidence(diagnostics, vault, project, field) {
  const sources = {
    train: ["grant", "train", "runner.lock", "records_root"],
    paused: ["paused", "grant", "records_root"], budget: ["budget", "records_root"],
    pending_notes: ["pending_notes", "records_root"],
    incoming: ["incoming", "bus"], pending: ["pending", "held", "bus"], held: ["held", "pending", "bus"],
  }[field] || [field];
  const candidates = sources.map(key => [project, key]);
  if (sources.includes("bus")) candidates.push([null, "bus"]);
  candidates.push([null, "bindings"]);
  let info;
  for (const [owner, key] of candidates) {
    for (const d of diagnostics) {
      if (d.vault !== vault || d.project !== owner || d.field !== key) continue;
      if (deliveryIssue(d)) return d;
      info ??= d;
    }
  }
  return info;
}

export function deliveryReason(diagnostics, vault, project, field, fallback = "Unavailable") {
  return deliveryEvidence(diagnostics, vault, project, field)?.reason || fallback;
}

export function deliveryIntake(wiki, diagnostics, projects = wiki.projects, issues = []) {
  let total = 0, unknown = false;
  const details = [], evidence = new Set(issues);
  for (const { project, inbox } of projects) {
    const parts = intakeFields.map(field => {
      const value = inbox[field];
      if (value === null) {
        unknown = true;
        const source = deliveryEvidence(diagnostics, wiki.vault, project, field);
        if (source) evidence.add(source);
      } else total += value;
      return field + " " + (value ?? "—");
    });
    details.push(project + " · " + parts.join(", "));
  }
  for (const d of evidence) details.push([d.project, d.field, d.reason].filter(Boolean).join(" · "));
  return { label: unknown ? (total ? total + "+" : "—") : String(total), tooltip: details.join("\n") };
}

// Compare components on the same host only. A matching prefix must end at a separator.
function deliveryPath(path, project) {
  let normalized = (path ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (project !== undefined) normalized += "/projects/" + project;
  return /^(?:[A-Za-z]:\/|\/\/)/.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function deliveryMatch(terminal, space, host, wikis) {
  if (!terminal || terminal.machine !== host || !wikis?.length || (terminal.state && terminal.state !== "live")) return null;
  const label = terminal.labels?.role;
  const explicit = label === "supervisor" || label === "driver";
  const name = (terminal.name ?? "").toLowerCase();
  const tokens = name.split(/[^\p{L}\p{N}]+/u).filter(s => s === "supervisor" || s === "driver");
  if (/^sup-./.test(name)) tokens.unshift("supervisor");
  const inferred = tokens.length === 1 && (tokens[0] === "driver" || /^(supervisor|sup)-./.test(name));
  const role = explicit ? label : inferred ? tokens[0] : null;
  if (!role) return null;
  const cwd = deliveryPath(terminal.cwd), tab = space?.tabs?.find(t => t.id === terminal.tab);
  const names = [space?.name, tab?.name, tab?.title, terminal.title, terminal.name];
  const candidates = wikis.flatMap(wiki => wiki.projects.map(({ project }) => ({ wiki, project, role })));
  for (const test of [
    ({ wiki, project }) => (cwd + "/").startsWith(deliveryPath(wiki.vault, project) + "/"),
    ({ project }) => terminal.labels?.project === project,
    ({ project }) => names.includes(project),
  ]) {
    const hits = candidates.filter(test);
    if (hits.length) return hits.length === 1 ? hits[0] : null;
  }
  if (!explicit || !terminal.cwd) return null;
  const roots = wikis.filter(w => deliveryPath(w.vault) === cwd);
  if (roots.length !== 1) return null;
  const wiki = roots[0];
  if (wiki.projects.length === 1) return { wiki, project: wiki.projects[0].project, role, root: true };
  return role === "supervisor" && wiki.projects.length > 1 ? { wiki, project: null, role } : null;
}

// Resolve once per frame. A shared root with multiple live Supervisors is ambiguous for both cards and clicks.
export function deliveryLinks(hosts, model) {
  const links = new Map();
  // Keep the full set for the button even when ambiguous shared cards are removed below.
  model.deliverySupervisors = new Map();
  if (![...hosts.values()].some(state => state.snapshot?.wikis.length)) return links;
  const spacesById = new Map(model.sp.map(s => [s.id, s]));
  const agentsByAddress = new Map(model.every.map(a => [a.address, a]));
  const sharedRoots = new Map();
  for (const terminal of model.all) {
    if (terminal.state !== "live") continue;
    const agent = agentsByAddress.get(terminal.address);
    const space = spacesById.get(terminal.space ?? agent?.space);
    const machine = terminal.machine !== undefined ? terminal.machine
      : space?.machine !== undefined ? space.machine
      : terminal.address.includes("/") ? terminal.address.split("/")[0] : null;
    const wikis = hosts.get(machine)?.snapshot?.wikis;
    if (!wikis) continue;
    const match = deliveryMatch({ ...terminal, machine, tab: terminal.tab ?? agent?.tab }, space, machine, wikis);
    if (!match) continue;
    if (match.role === "supervisor") {
      const tiers = model.deliverySupervisors.get(match.wiki) ?? new Map();
      const key = match.root ? null : match.project;
      const addresses = tiers.get(key) ?? [];
      addresses.push(terminal.address);
      tiers.set(key, addresses);
      model.deliverySupervisors.set(match.wiki, tiers);
    }
    if (!match.project) sharedRoots.set(match.wiki, (sharedRoots.get(match.wiki) ?? 0) + 1);
    links.set(terminal.address, { ...match, machine, space, terminal });
  }
  for (const [address, link] of links) if (!link.project && sharedRoots.get(link.wiki) > 1) links.delete(address);
  return links;
}

export function deliveryPill(link) {
  if (!link) return null;
  const label = link.project ?? wikiName(link.wiki);
  return { label, tone: "accent", accessibilityLabel: link.role + " · " + label };
}

export function deliveryFocus(model, state, wiki, project) {
  const matches = [...model.deliveryLinks.values()].filter(m => m.wiki === wiki && (!m.project || m.project === project));
  for (const key of [project, null]) {
    const live = matches.filter(m => m.role === "supervisor" && m.project === key);
    if (live.length) return live.length === 1 ? () => focusAgent(live[0].terminal.address) : null;
  }
  const unique = state.snapshot.wikis.filter(w => w.projects.some(p => p.project === project)).length === 1;
  const path = deliveryPath(wiki.vault, project);
  const spaces = model.sp.filter(s => (s.machine ?? null) === state.host && (
    matches.some(m => m.space === s) || (unique && s.name === project) || (deliveryPath(s.folder) + "/").startsWith(path + "/")));
  if (spaces.length !== 1) return null;
  return () => { const { id } = spaces[0]; prepareSpace(id); run("space.select", { id }); };
}

export function supervisorTarget(tiers, project, fallback) {
  const targets = tiers?.get(project) ?? tiers?.get(null) ?? [];
  const ambiguous = targets.length > 1;
  const action = ambiguous ? null : targets.length ? () => focusAgent(targets[0]) : fallback;
  const tip = ambiguous ? "Multiple live Supervisors match this project"
    : targets.length ? "Focus the live Supervisor"
    : fallback ? "No live Supervisor · Select the matching space"
    : "No live Supervisor or unique matching space on this host";
  return { action, tip };
}

export function deliveryWaveWarning(train) {
  return train?.waves_remaining != null && train.max_waves > 0 && train.waves_remaining / train.max_waves < 0.2;
}

export function deliveryRank({ train, budget }) {
  const state = train?.state;
  if (state === "crashed") return 0;
  if (state === "held") return 1;
  if (budget?.paused || (state === "running" && train.paused)) return 2;
  if (state === "running") {
    const warning = budget?.signals?.some(s => s.level === "warning" || s.level === "paused");
    return deliveryWaveWarning(train) || warning ? 3 : 4;
  }
  return { ready: 5, ended: 6, idle: 7 }[state] ?? 8;
}

export function deliveryOrder(a, b, sort = "attention") {
  return (sort === "name" ? 0 : deliveryRank(a) - deliveryRank(b)) || a.project.localeCompare(b.project);
}
