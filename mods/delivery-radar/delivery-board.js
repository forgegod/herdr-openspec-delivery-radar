import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, window } from "herdr";
import { button } from "./button.js";
import { stop } from "./focus.js";
import { deliveryVisible, intakeFields, laneFields, missingCli } from "./delivery-client.js";
import { openSettings, saveDelivery } from "./delivery-settings.js";
import { compactTrain, deliveryCell, drawDeliveryTrain } from "./delivery-train-view.js";
import { deliveryFocus, deliveryIntake, deliveryIssue, deliveryOrder, deliveryAdvice, deliveryExplanation, deliveryLabel, trainContext, unmatchedLabel, supervisorTarget, wikiName } from "./delivery-model.js";

function deliveryIcon(name) {
  return svg("mods/delivery-radar/icons/" + name + ".svg").size(12).flex_none();
}

function deliveryControl(view, t, id, el, action) {
  el.on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click((_, cx) => { cx.stop_propagation(); action?.(cx); });
  return action ? stop(view, t, id, el.cursor_pointer()) : el;
}

function trainCard(view, model, state, wiki, p, id, t) {
  const focus = deliveryFocus(model, state, wiki, p.project);
  const reason = field => deliveryExplanation(state.snapshot.diagnostics, wiki.vault, p, field);
  const context = !p.train || p.train.state === "unverified" ? reason("train") : trainContext(p.train.reason);
  const row = v_flex().id(id).flex_none().px(8).py(8).gap(4).rounded(6).text_color(t.foreground)
    .tooltip([state.host ?? "This computer", wikiName(wiki), deliveryLabel(p.project), context].filter(Boolean).join(" · "));
  if (focus) deliveryControl(view, t, id, row.role("button").accessibility_label(deliveryLabel(p.project))
    .hover(h => h.bg(t.hover)).active(h => h.bg(t.selected)), focus);
  return { row, focus, reason };
}

function drawWiki(view, panel, model, state, wiki, id, t, now, visible) {
  const { diagnostics } = state.snapshot, { folded } = state;
  const issues = diagnostics.filter(d => d.vault === wiki.vault && deliveryIssue(d));
  const total = deliveryIntake(wiki, diagnostics, wiki.projects, issues), open = !folded.has(wiki.vault);
  const count = wiki.projects.length;
  const header = h_flex().id(id).h(28).flex_none().items_center().gap(4).font_medium().text_size(11)
    .role("button").accessibility_label(wikiName(wiki))
    .tooltip([wikiName(wiki), total.tooltip].filter(Boolean).join("\n"))
    .child(deliveryIcon("folder-git-2"))
    .child(div().truncate().flex_1().min_w(0).child(wikiName(wiki)))
    .child(count + (count === 1 ? " project" : " projects"))
    .child(div().when(parseInt(total.label, 10) > 0, el => el.text_color(t.accent)).child("Intake " + total.label))
    .when(issues.length > 0, el => el.child(h_flex().items_center().gap(2).text_color(t.blocked)
      .child(deliveryIcon("triangle-alert")).child(issues.length + (issues.length === 1 ? " issue" : " issues"))))
    .child(deliveryIcon(open ? "chevron-down" : "chevron-right"));
  panel.child(deliveryControl(view, t, id, header, cx => {
    if (open) folded.add(wiki.vault); else folded.delete(wiki.vault);
    cx.notify();
  }));
  if (!open) return;
  const projects = wiki.projects.map((p, index) => ({ p, index }));
  projects.sort((a, b) => deliveryOrder(a.p, b.p, view.cockpit.sort));
  for (const { p, index } of projects) {
    const rowId = id + "-project-" + index;
    const { row, focus, reason } = trainCard(view, model, state, wiki, p, rowId, t);
    const next = drawDeliveryTrain(row, rowId, p, reason, now, t);
    if (visible && next < Infinity) view.deliveryClocks.push({ next, state, wiki });
    row.child(h_flex().gap(4).children(laneFields.map((key, i) =>
      deliveryCell(["Now", "Next", "Later", "Parked"][i], p.lanes[key],
        p.lanes[key] == null ? reason(key) : undefined, t.foreground, t))));
    const intake = deliveryIntake(wiki, diagnostics, [p]);
    const values = intakeFields.map((key, i) => ["Incoming", "Pending", "Held", "Notes"][i] + " " + (p.inbox[key] ?? "—"));
    row.child(div().text_size(11).text_color(t.muted).tooltip(intake.tooltip)
      .child("Intake " + intake.label + " · " + values.join("  ")));
    const { action, tip } = supervisorTarget(model.deliverySupervisors.get(wiki), p.project, focus);
    const key = rowId + "-supervisor";
    const control = button(t, key, { variant: "outline", size: "micro", text: "Focus Supervisor", disabled: !action });
    row.child(h_flex().child(deliveryControl(view, t, key, control.tooltip(tip), action)));
    panel.child(row);
  }
}

function deliveryFreshness(view, state, now, t, visible) {
  const { received_at_ms, observed_at_ms } = state.snapshot;
  const minutes = Math.max(0, Math.floor((now - received_at_ms) / 60000));
  const stale = minutes >= 3;
  const text = !minutes ? "Updated just now" : (stale ? "Stale · updated " : "Updated ") + minutes + "m ago";
  if (visible && Number.isFinite(received_at_ms)) {
    const next = received_at_ms + (minutes + 1) * 60000;
    view.deliveryClocks.push({ next, state, wiki: { vault: "__freshness__" } });
  }
  return div().flex_none().text_color(stale ? t.blocked : t.muted)
    .tooltip(new Date(observed_at_ms).toISOString()).child(text);
}

export function deliveryBoard(view, model, t, now) {
  const panel = v_flex().id("delivery-board").flex_1().min_h(0).overflow_y_scroll().track_scroll(view.boardScroll)
    .px(8).text_size(12).text_color(t.foreground);
  const visible = deliveryVisible();
  const hosts = [...view.delivery.hosts.values()];
  const configured = hosts.filter(s => s.prefs.roots.length).length;
  const environment = window()?.platform !== "windows" ? "POSIX" : settings()?.wsl ? "WSL" : "Native Windows";
  for (const state of hosts) {
    const { host, prefs, snapshot, online, error } = state;
    const id = "delivery-" + (host === null ? "local" : "remote-" + host);
    const name = host ?? "This computer";
    const message = (text, tip = text) => panel.child(div().flex_none().truncate().tooltip(tip).text_color(t.muted).child(text));
    const setup = (text, key = id + "-settings") => deliveryControl(view, t, key,
      button(t, key, { text, variant: "outline", size: "micro" }), cx => openSettings(view, host, cx));
    const healthy = online && !error;
    const unconfigured = !snapshot && !prefs.roots.length && healthy;
    const hide = unconfigured || (healthy && host === null && prefs.roots.length && configured === 1);
    if (hide && prefs.collapsed) state.prefs = saveDelivery(host, { ...prefs, collapsed: false });
    if (unconfigured) {
      if (host === null && !configured) {
        panel.child(v_flex().flex_none().p(8).gap(6).rounded(6).bg(t.selected)
          .child(div().font_medium().text_size(14).child("Track your delivery trains"))
          .child("Choose folders to search for delivery wikis and see project progress here.")
          .child(div().text_color(t.muted).child(name + " · " + environment))
          .child(h_flex().child(setup("Choose folders…"))));
      } else panel.child(h_flex().h(28).items_center().flex_none().child(setup("Set up " + name)));
      continue;
    }
    if (!hide) {
      const label = host === null && environment === "WSL" ? name + " · WSL" : name;
      const toggle = h_flex().id(id).role("button").accessibility_label(label).flex_1().min_w(0).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().child(label))
        .child(deliveryIcon(prefs.collapsed ? "chevron-right" : "chevron-down"));
      panel.child(h_flex().flex_none().h(28).items_center().gap(4).child(setup("Settings"))
        .child(deliveryControl(view, t, id, toggle, cx => {
          state.prefs = saveDelivery(host, { ...prefs, collapsed: !prefs.collapsed });
          cx.notify();
        })));
      if (prefs.collapsed) continue;
    }
    if (!online) message("Offline");
    if (error === missingCli) {
      message("delivery-wiki was not found on " + name);
      message(missingCli);
      panel.child(h_flex().flex_none().child(setup("Open settings", id + "-open-settings")));
    } else if (error) message(error);
    if (snapshot) panel.child(deliveryFreshness(view, state, now, t, visible));
    if (state.busy && !snapshot) message("Discovering wikis…");
    if (snapshot && !snapshot.wikis.length) {
      message("No wikis found");
      message("Looked for " + prefs.filter + " in " + prefs.roots.join(", ") + " · depth " + prefs.maxDepth);
    }
    if (!snapshot) continue;
    for (const d of snapshot.diagnostics) {
      if (!snapshot.wikis.some(w => w.vault === d.vault)) {
        const label = unmatchedLabel(d);
        message(label, label + " · " + deliveryAdvice(d));
      }
    }
    snapshot.wikis.forEach((wiki, i) => drawWiki(view, panel, model, state, wiki, id + "-wiki-" + i, t, now, visible));
  }
  return panel.child(div().flex_none().h(8));
}

export function trainsSection(view, model, t, now) {
  const entries = [], mode = view.cockpit.trains;
  if (mode !== "off") for (const state of view.delivery.hosts.values()) {
    for (const wiki of state.snapshot?.wikis ?? []) {
      for (const p of wiki.projects) {
        if (mode === "all" || p.budget?.paused || ["running", "held", "crashed"].includes(p.train?.state))
          entries.push({ state, wiki, p });
      }
    }
  }
  if (!entries.length) {
    view.trainCount = view.trainsH = 0;
    view.trainsLayout = null;
    return null;
  }
  entries.sort((a, b) => deliveryOrder(a.p, b.p));
  const visible = deliveryVisible();
  const rows = [], heights = [];
  for (const { state, wiki, p } of entries.slice(0, 4)) {
    const { row, reason } = trainCard(view, model, state, wiki, p, "cockpit-train-" + rows.length, t);
    const { height, next } = compactTrain(row, p, reason, now, t);
    if (visible && next < Infinity) view.deliveryClocks.push({ next, state, wiki });
    rows.push(row.h(height));
    heights.push(height);
  }
  view.trainCount = rows.length;
  const more = entries.length - rows.length;
  if (more) {
    const id = "cockpit-trains-more", text = "Show " + more + " more in Delivery";
    const link = div().id(id).h(24).px(8).flex_none().role("button")
      .accessibility_label(text).text_color(t.accent).hover(h => h.underline()).child(text);
    rows.push(deliveryControl(view, t, id, link, cx => view.selectView("delivery", cx)));
    heights.push(24);
  }
  const signature = heights.join(",");
  if (view.trainsLayout !== signature) {
    view.trainsLayout = signature;
    view.trainsH = heights.reduce((sum, h) => sum + h, 24);
  }
  const zoom = Number(settings()?.zoom) || 1;
  return v_flex().id("cockpit-trains").flex_none().text_size(12)
    .on_size_change(size => { view.trainsH = size.height / zoom; })
    .child(h_flex().flex_none().h(24).px(8).gap(8).items_center().font_medium().text_color(t.muted)
      .child("Trains").child(div().flex_1().h(1).bg(t.border)))
    .children(rows);
}
