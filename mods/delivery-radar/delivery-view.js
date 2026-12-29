import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run } from "herdr";
import { intakeFields, laneFields } from "./delivery-client.js";
import { deliveryButton, deliveryEditor, drawDeliverySettings, saveDelivery } from "./delivery-settings.js";
import { drawDeliveryTrain } from "./delivery-train-view.js";
import { focusAgent } from "./zoom.js";
import { prepareSpace } from "./space-arrival.js";

function wikiName(wiki) {
  return wiki.alias.split(/[\\/]/).filter(Boolean).pop() || wiki.alias;
}

export function deliveryReason(diagnostics, vault, project, field) {
  const reason = (key, name) => diagnostics.find(d => d.vault === vault && d.project === key && d.field === name)?.reason;
  const sources = {
    train: ["grant", "train", "runner.lock"], paused: ["paused", "grant"], budget: ["budget"],
  }[field];
  if (sources) {
    for (const key of sources) {
      const own = reason(project, key);
      if (own) return own;
    }
    return reason(project, "records_root") || reason(null, "bindings") || "Unavailable";
  }
  const linked = field === "pending" ? "held" : field === "held" ? "pending" : null;
  return reason(project, field) || (linked && reason(project, linked))
    || (intakeFields.includes(field) && reason(project, field === "pending_notes" ? "records_root" : "bus"))
    || (field === "pending_notes" && reason(null, "bindings"))
    || reason(null, "bus") || reason(null, "bindings") || "Unavailable";
}

export function deliveryIntake(wiki, diagnostics, projects = wiki.projects) {
  let total = 0, unknown = false;
  const details = [];
  for (const { project, inbox } of projects) {
    const parts = intakeFields.map(field => {
      const value = inbox[field];
      if (value === null) unknown = true;
      else total += value;
      return field + " " + (value ?? deliveryReason(diagnostics, wiki.vault, project, field));
    });
    details.push(project + " · " + parts.join(", "));
  }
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

function deliveryFocus(model, state, wiki, project) {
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

function supervisorButton(id, tiers, project, fallback, t) {
  const targets = tiers?.get(project) ?? tiers?.get(null) ?? [];
  const ambiguous = targets.length > 1;
  const action = ambiguous ? null : targets.length ? () => focusAgent(targets[0]) : fallback;
  const tip = ambiguous ? "Multiple live Supervisors match this project"
    : targets.length ? "Focus the live Supervisor"
    : fallback ? "No live Supervisor · Select the matching space"
    : "No live Supervisor or unique matching space on this host";
  const label = "Focus Supervisor";
  return div().id(id + "-supervisor").role("button").accessibility_label(label).tooltip(tip)
    .text_size(11).text_color(action ? t.accent : t.muted).px(4).py(2).child(label)
    .when(Boolean(action), el => el.cursor_pointer().hover(h => h.underline()))
    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click((_, cx) => { cx.stop_propagation(); action?.(); });
}

function drawWiki(view, panel, model, state, wiki, id, t, now) {
  const { diagnostics } = state.snapshot, { folded } = state;
  const total = deliveryIntake(wiki, diagnostics), open = !folded.has(wiki.vault);
  const issues = diagnostics.filter(d => d.vault === wiki.vault)
    .map(d => [d.project, d.field, d.reason].filter(Boolean).join(" · "));
  const header = (open ? "▾ " : "▸ ") + wikiName(wiki) + " · Intake " + total.label + (issues.length ? " ⚠" : "");
  panel.child(div().id(id).h(24).flex_none().truncate().cursor_pointer().font_medium()
    .when(parseInt(total.label, 10) > 0, el => el.text_color(t.accent))
    .tooltip([wiki.vault, total.tooltip, ...issues].join("\n")).child(header)
    .on_click((_, cx) => { if (open) folded.add(wiki.vault); else folded.delete(wiki.vault); cx.notify(); }));
  if (!open) return;
  wiki.projects.forEach((p, index) => {
    const intake = deliveryIntake(wiki, diagnostics, [p]);
    const focus = deliveryFocus(model, state, wiki, p.project);
    const rowId = id + "-project-" + index;
    const row = v_flex().id(rowId).flex_none().px(6).py(3)
      .when(Boolean(focus), el => el.cursor_pointer().role("button").hover(h => h.bg(t.selected)).on_click(focus))
      .child(div().truncate().tooltip(intake.tooltip).child(p.project + " · Intake " + intake.label));
    for (const fields of [intakeFields, laneFields]) {
      const counts = fields === intakeFields ? p.inbox : p.lanes;
      const labels = fields === intakeFields ? ["Incoming", "Pending", "Held", "Notes"] : ["Now", "Next", "Later", "Parked"];
      const values = fields.map((k, i) => labels[i] + " " + (counts[k] ?? "—"));
      const details = fields.map((k, i) => labels[i] + " " + (counts[k] ?? deliveryReason(diagnostics, wiki.vault, p.project, k)));
      row.child(div().text_size(11).text_color(t.muted).truncate().tooltip(details.join("\n")).child(values.join("  ")));
    }
    const next = drawDeliveryTrain(row, p, field => deliveryReason(diagnostics, wiki.vault, p.project, field), now, t);
    if (next < Infinity) view.deliveryClocks.push({ next, state, wiki });
    row.child(supervisorButton(rowId, model.deliverySupervisors.get(wiki), p.project, focus, t));
    panel.child(row);
  });
}

export function deliveryPanel(view, model, t) {
  const client = view.delivery, now = Date.now();
  view.deliveryClocks = [];
  const panel = v_flex().id("delivery-wikis").flex_none().max_h(180).overflow_y_scroll()
    .px(8).text_size(12).text_color(t.foreground);
  panel.child(deliveryButton("delivery-toggle", (view.deliveryHidden ? "▸ " : "▾ ") + "Delivery Wikis",
    (_, cx) => { view.deliveryHidden = !view.deliveryHidden; cx.notify(); }).h(24).font_medium());
  if (view.deliveryHidden) return panel;
  for (const state of client.hosts.values()) {
    const { host, prefs, snapshot, online, error, stale } = state;
    const id = "delivery-" + (host === null ? "local" : "remote-" + host);
    const message = text => panel.child(div().flex_none().truncate().tooltip(text).text_color(t.muted).child(text));
    panel.child(h_flex().flex_none().h(24).items_center()
      .child(deliveryButton(id, (prefs.collapsed ? "▸ " : "▾ ") + (host ?? "Local"), (_, cx) => {
        state.prefs = saveDelivery(host, { ...prefs, collapsed: !prefs.collapsed });
        cx.notify();
      }).flex_1().min_w(0).truncate())
      .child(deliveryButton(id + "-settings", state.editor ? "Cancel" : "Settings", (_, cx) => {
        state.editor = state.editor ? null : deliveryEditor(prefs);
        cx.notify();
      }))
      .child(deliveryButton(id + "-refresh", "Refresh", (_, cx) => { client.refresh(host, cx); cx.notify(); })));
    if (state.editor) drawDeliverySettings(panel, client, state, id);
    if (prefs.collapsed) continue;
    if (!online) message("Offline");
    if (error) message(error);
    if (snapshot) message((stale ? "Stale · " : "") + "Observed " + new Date(snapshot.observed_at_ms).toISOString());
    if (!snapshot) {
      if (state.busy) message("Discovering wikis…");
      continue;
    }
    if (!snapshot.wikis.length) message("No wikis found");
    for (const d of snapshot.diagnostics) {
      if (!snapshot.wikis.some(w => w.vault === d.vault))
        message([d.vault, d.project, d.field, d.reason].filter(Boolean).join(" · "));
    }
    snapshot.wikis.forEach((wiki, i) => drawWiki(view, panel, model, state, wiki, id + "-wiki-" + i, t, now));
  }
  return panel;
}
