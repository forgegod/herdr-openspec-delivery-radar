import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, window } from "herdr";
import { alpha } from "./color.js";
import { button } from "./button.js";
import { stop } from "./focus.js";
import { deliveryVisible, missingCli } from "./delivery-client.js";
import { cleanError, openSettings, saveDelivery } from "./delivery-settings.js";
import { compactTrain, drawDeliveryTrain } from "./delivery-train-view.js";
import {
  actionableIssue, compactTrainIssue, deliveryAdvice, deliveryAlerts, deliveryExplanation,
  deliveryFocus, deliveryIntake, deliveryIssue, deliveryLabel, deliveryOrder,
  projectInlineNotes, supervisorTarget, trainContext, unmatchedLabel, wikiInlineNotes, wikiName,
} from "./delivery-model.js";

function deliveryIcon(name) {
  return svg("mods/delivery-radar/icons/" + name + ".svg").size(12).flex_none();
}

function deliveryControl(view, t, id, el, action) {
  el.on_mouse_down("left", (_, cx) => cx.stop_propagation())
    .on_click((_, cx) => { cx.stop_propagation(); action?.(cx); });
  return action ? stop(view, t, id, el.cursor_pointer()) : el;
}

function deliveryCallout(lines, tone, t, icon = "triangle-alert", muted = false) {
  const bg = muted ? alpha(t.foreground, "07") : tone ? alpha(tone, "0d") : alpha(t.foreground, "07");
  const color = muted ? t.muted : (tone ?? t.muted);
  return div().flex().flex_none().gap(5).px(6).py(4).rounded(4).bg(bg)
    .when(Boolean(icon), el => el.child(deliveryIcon(icon).mt(2).text_color(color)))
    .child(v_flex().flex_1().min_w(0).gap(2).children(lines.map(line =>
      div().text_size(11).line_height("15px").text_color(color).child(line))));
}

function trainCard(view, model, state, wiki, p, id, t, fallbackAction = null) {
  const focus = deliveryFocus(model, state, wiki, p.project);
  const act = focus ?? fallbackAction;
  const reason = field => deliveryExplanation(state.snapshot.diagnostics, wiki.vault, p, field);
  const context = !p.train || p.train.state === "unverified" ? reason("train") : trainContext(p.train.reason);
  const crashed = p.train?.state === "crashed";
  const row = v_flex().id(id).flex_none().px(7).py(7).gap(4).rounded(6).border(1)
    .border_color(crashed && t.ansi1 ? alpha(t.ansi1, "66") : t.border)
    .bg(alpha(t.foreground, "0a")).text_color(t.foreground)
    .tooltip([state.host ?? "This computer", wikiName(wiki), deliveryLabel(p.project), context].filter(Boolean).join(" · "));
  if (act) deliveryControl(view, t, id, row.role("button").accessibility_label(deliveryLabel(p.project))
    .hover(h => h.bg(alpha(t.foreground, "12"))).active(h => h.bg(t.selected)), act);
  return { row, focus, reason };
}

function drawWiki(view, panel, model, state, wiki, id, t, now, visible, wikiIndex = 0) {
  const { diagnostics } = state.snapshot, { folded } = state;
  const owners = new Map(wiki.projects.map(p => [p.project, p]));
  const issues = diagnostics.filter(d => d.vault === wiki.vault && deliveryIssue(d));
  const actionable = issues.filter(d => actionableIssue(d, owners.get(d.project)));
  const total = deliveryIntake(wiki, diagnostics, wiki.projects, issues), open = !folded.has(wiki.vault);
  const count = wiki.projects.length;
  const header = v_flex().id(id).h(40).flex_none().justify_center().gap(2)
    .when(wikiIndex > 0, el => el.mt(4))
    .font_medium().text_size(11)
    .role("button").accessibility_label(wikiName(wiki))
    .tooltip([wikiName(wiki), total.tooltip].filter(Boolean).join("\n"))
    .child(h_flex().items_center().gap(4)
      .child(deliveryIcon("folder-git-2"))
      .child(div().truncate().flex_1().min_w(0).child(wikiName(wiki)))
      .child(deliveryIcon(open ? "chevron-down" : "chevron-right")))
    .child(h_flex().items_center().gap(6).pl(16).font_normal().text_color(t.muted)
      .child(count + (count === 1 ? " project" : " projects"))
      .child(div().when(parseInt(total.label, 10) > 0, el => el.text_color(t.accent)).child("Intake " + total.label))
      .when(actionable.length > 0, el => el.child(h_flex().items_center().gap(2).text_color(t.blocked)
        .child(deliveryIcon("triangle-alert"))
        .child(actionable.length + (actionable.length === 1 ? " issue" : " issues")))));
  panel.child(deliveryControl(view, t, id, header, cx => {
    if (open) folded.add(wiki.vault); else folded.delete(wiki.vault);
    cx.notify();
  }));
  if (!open) return;
  const wikiNotes = wikiInlineNotes(wiki, diagnostics);
  if (wikiNotes.alerts.length) panel.child(deliveryCallout(wikiNotes.alerts, t.blocked, t));
  if (wikiNotes.idleSummary.length) panel.child(deliveryCallout(wikiNotes.idleSummary, t.muted, t, "triangle-alert", true));
  const projects = wiki.projects.map((p, index) => ({ p, index }));
  projects.sort((a, b) => deliveryOrder(a.p, b.p, view.cockpit.sort));
  for (const { p, index } of projects) {
    const rowId = id + "-project-" + index;
    const { row, focus, reason } = trainCard(view, model, state, wiki, p, rowId, t);
    const pNotes = projectInlineNotes(wiki, p, diagnostics, wikiNotes.groupedIdle.has(p.project));
    const alertsBlock = pNotes.alerts.length
      ? deliveryCallout(pNotes.alerts, pNotes.crashed ? (t.ansi1 ?? t.blocked) : t.blocked, t)
      : null;
    const notesBlock = pNotes.notes.length
      ? deliveryCallout(pNotes.notes, t.muted, t, "triangle-alert", true)
      : null;
    const intake = deliveryIntake(wiki, diagnostics, [p]);
    const next = drawDeliveryTrain(row, rowId, p, reason, now, t, {
      alertsBlock, notesBlock, intake, ps: model.ps,
    });
    if (visible && next < Infinity) view.deliveryClocks.push({ next, state, wiki });
    const { action, tip, ambiguous } = supervisorTarget(model.deliverySupervisors.get(wiki), p.project, focus);
    const key = rowId + "-supervisor";
    const control = button(t, key, { variant: "outline", size: "micro", text: "Focus Supervisor", disabled: !action });
    const supBox = v_flex().gap(3)
      .child(h_flex().child(deliveryControl(view, t, key, control.tooltip(tip), action)));
    if (!action) {
      supBox.child(div().text_size(11).line_height("15px").text_color(ambiguous ? t.blocked : (t.dim ?? t.muted)).child(tip));
    }
    row.child(supBox);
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
    .px(8).gap(6).text_size(12).text_color(t.foreground);
  const visible = deliveryVisible();
  const hosts = [...view.delivery.hosts.values()];
  const configured = hosts.filter(s => s.prefs.roots.length).length;
  const environment = window()?.platform !== "windows" ? "POSIX" : settings()?.wsl ? "WSL" : "Native Windows";
  for (const state of hosts) {
    const { host, prefs, snapshot, online, error } = state;
    const id = "delivery-" + (host === null ? "local" : "remote-" + host);
    const name = host ?? "This computer";
    const message = (text, tip = text) => panel.child(div().flex_none().line_height("16px").tooltip(tip).text_color(t.muted).child(text));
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
      panel.child(deliveryCallout(["delivery-wiki was not found on " + name, missingCli], t.blocked, t));
      panel.child(h_flex().flex_none().child(setup("Open settings", id + "-open-settings")));
    } else if (error) {
      panel.child(deliveryCallout([cleanError(error)], t.ansi1 ?? t.blocked, t));
    }
    if (snapshot) panel.child(deliveryFreshness(view, state, now, t, visible));
    if (state.busy && !snapshot) message("Discovering wikis…");
    if (snapshot && !snapshot.wikis.length) {
      message("No wikis found");
      message("Looked for " + prefs.filter + " in " + prefs.roots.join(", ") + " · depth " + prefs.maxDepth);
    }
    if (!snapshot) continue;
    for (const d of snapshot.diagnostics) {
      if (!snapshot.wikis.some(w => w.vault === d.vault)) {
        const label = unmatchedLabel(d), advice = deliveryAdvice(d);
        panel.child(deliveryCallout([label, advice], t.blocked, t).tooltip(label + " · " + advice));
      }
    }
    snapshot.wikis.forEach((wiki, i) => drawWiki(view, panel, model, state, wiki, id + "-wiki-" + i, t, now, visible, i));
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
  const openDelivery = cx => view.selectView("delivery", cx);
  const rows = [], heights = [];
  for (const { state, wiki, p } of entries.slice(0, 4)) {
    const { diagnostics } = state.snapshot;
    const { row, reason } = trainCard(view, model, state, wiki, p, "cockpit-train-" + rows.length, t, openDelivery);
    const issue = compactTrainIssue(wiki, p, diagnostics);
    const intake = deliveryIntake(wiki, diagnostics, [p]);
    const { height, next } = compactTrain(row, p, reason, now, t, { issue, intake, ps: model.ps });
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
    rows.push(deliveryControl(view, t, id, link, openDelivery));
    heights.push(24);
  }
  const { issues, hostError } = deliveryAlerts(view.delivery.hosts.values());
  const signature = heights.join(",") + ":" + (issues > 0 ? 1 : 0);
  if (view.trainsLayout !== signature) {
    view.trainsLayout = signature;
    view.trainsH = 24 + heights.reduce((sum, h) => sum + h + 4, 0);
  }
  const zoom = Number(settings()?.zoom) || 1;
  const heading = h_flex().flex_none().h(24).px(8).gap(8).items_center().font_medium().text_color(t.muted)
    .child("Trains").child(div().flex_1().h(1).bg(t.border));
  if (issues > 0) {
    const alertId = "cockpit-trains-issues";
    const alertColor = hostError ? (t.ansi1 ?? t.blocked) : t.blocked;
    const alertLabel = issues + (issues === 1 ? " delivery issue" : " delivery issues") + " · Open Delivery";
    const alertBtn = h_flex().id(alertId).items_center().gap(3).flex_none().role("button")
      .accessibility_label(alertLabel).text_color(alertColor).hover(h => h.underline())
      .child(svg("mods/delivery-radar/icons/triangle-alert.svg").size(11).flex_none().text_color(alertColor))
      .child(String(issues));
    heading.child(deliveryControl(view, t, alertId, alertBtn, openDelivery));
  }
  return v_flex().id("cockpit-trains").flex_none().gap(4).text_size(12)
    .on_size_change(size => { view.trainsH = size.height / zoom; })
    .child(heading)
    .children(rows);
}
