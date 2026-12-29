import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, window } from "herdr";
import { intakeFields, laneFields } from "./delivery-client.js";
import { deliveryButton, openSettings, saveDelivery } from "./delivery-settings.js";
import { deliveryCountdown, drawDeliveryTrain } from "./delivery-train-view.js";
import { deliveryFocus, deliveryIntake, deliveryReason, supervisorTarget, wikiName } from "./delivery-model.js";

function deliveryChevron(open) {
  return svg("mods/delivery-radar/icons/chevron-" + (open ? "down" : "right") + ".svg").size(12).flex_none();
}

function supervisorButton(id, tiers, project, fallback, t) {
  const { action, tip } = supervisorTarget(tiers, project, fallback);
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
  const header = wikiName(wiki) + " · Intake " + total.label + (issues.length ? " ⚠" : "");
  panel.child(h_flex().id(id).h(24).flex_none().items_center().cursor_pointer().font_medium()
    .when(parseInt(total.label, 10) > 0, el => el.text_color(t.accent))
    .tooltip([wiki.vault, total.tooltip, ...issues].join("\n"))
    .child(div().truncate().flex_1().min_w(0).child(header)).child(deliveryChevron(open))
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

export function deliveryBoard(view, model, t, now) {
  const client = view.delivery;
  const panel = v_flex().id("delivery-board").flex_1().min_h(0).overflow_y_scroll().track_scroll(view.boardScroll)
    .px(8).text_size(12).text_color(t.foreground);
  for (const state of client.hosts.values()) {
    const { host, prefs, snapshot, online, error, stale } = state;
    const id = "delivery-" + (host === null ? "local" : "remote-" + host);
    const name = host ?? (window()?.platform === "windows" && settings()?.wsl ? "This computer · WSL" : "This computer");
    const message = text => panel.child(div().flex_none().truncate().tooltip(text).text_color(t.muted).child(text));
    panel.child(h_flex().flex_none().h(28).items_center().gap(4)
      .child(deliveryButton(id + "-settings", "Settings", (_, cx) => openSettings(view, host, cx)))
      .child(h_flex().id(id).role("button").accessibility_label(name).cursor_pointer().flex_1().min_w(0).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().child(name))
        .child(deliveryChevron(!prefs.collapsed))
        .on_click((_, cx) => {
          state.prefs = saveDelivery(host, { ...prefs, collapsed: !prefs.collapsed });
          cx.notify();
        })));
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
  return panel.child(div().flex_none().h(8));
}

export function trainsSection(view, model, t, now) {
  const rows = [];
  for (const state of view.delivery.hosts.values()) {
    for (const wiki of state.snapshot?.wikis ?? []) {
      for (const { train, budget, project } of wiki.projects) {
        if (!budget?.paused && !["running", "held", "crashed"].includes(train?.state)) continue;
        const clock = deliveryCountdown(train?.deadline_ms, now);
        if (clock.next < Infinity) view.deliveryClocks.push({ next: clock.next, state, wiki });
        const status = [train?.state, budget?.paused && "Budget paused"].filter(Boolean).join(" · ");
        const focus = deliveryFocus(model, state, wiki, project);
        rows.push(h_flex().id("cockpit-train-" + rows.length).flex_none().h(36).items_center().gap(6).px(8)
          .tooltip([state.host ?? "This computer", wikiName(wiki), project, train?.reason].filter(Boolean).join(" · "))
          .when(Boolean(focus), el => el.cursor_pointer().role("button").on_click(focus).hover(h => h.bg(t.hover)))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(project))
          .child(div().truncate().text_color(status === "running" ? t.working : t.blocked).child(status))
          .child(div().flex_none().text_color(t.dim).child(clock.text)));
      }
    }
  }
  if (!rows.length) { view.trainCount = view.trainsH = 0; return null; }
  const zoom = Number(settings()?.zoom) || 1;
  if (view.trainCount !== rows.length) view.trainsH = 24 + rows.length * 36;
  view.trainCount = rows.length;
  return v_flex().id("cockpit-trains").flex_none().text_size(12)
    .on_size_change(size => { view.trainsH = size.height / zoom; })
    .child(h_flex().flex_none().h(24).px(8).gap(8).items_center().font_medium().text_color(t.muted)
      .child("Trains").child(div().flex_1().h(1).bg(t.border)))
    .children(rows);
}
