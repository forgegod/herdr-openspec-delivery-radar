import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { button, radiusOf } from "./button.js";
import { glow, tip } from "./tip.js";
import { stop } from "./focus.js";
import { intakeFields } from "./delivery-client.js";
import { deliveryAlerts } from "./delivery-model.js";
import { openSettings } from "./delivery-settings.js";

const showStrip = view => !(view.height < 240);
const configuredHosts = view => [...view.delivery.hosts.values()].filter(s => s.prefs.roots.length);

export const railFirst = "rail-needs";
export const railFolded = view => view.width < 160;

export function cockpitStopVisible(view, id) {
  if (railFolded(view)) {
    if (id === "rail-undo") return Boolean(view.notice?.live);
    if (id === "rail-trains" || id === "rail-intake") return configuredHosts(view).length > 0;
    return id === railFirst || id === "rail-working";
  }
  if (["inbox-search", "inbox-scope", "inbox-new-space", "inbox-new-tab"].includes(id)) return true;
  if (view.inline.query) return id === "inbox-search-clear";
  if (id === "cockpit-setup") return showStrip(view) && !configuredHosts(view).length;
  return ["cockpit-overview", "cockpit-delivery", "cockpit-settings", "cockpit-refresh"].includes(id);
}

export function cockpitFrame(view, tree, model, t) {
  const configured = configuredHosts(view);
  const busy = configured.some(s => s.busy);
  const refresh = busy ? "Checking for wikis…" : configured.length ? "Refresh" : "Choose folders in Settings first";
  const setup = cx => openSettings(view, null, cx);
  const { issues, hostError } = deliveryAlerts(configured);
  const alertColor = hostError ? (t.ansi1 ?? t.blocked) : t.blocked;
  const tabs = h_flex().role("tab_list").gap(4);
  for (const label of ["Overview", "Delivery"]) {
    const name = label.toLowerCase(), id = "cockpit-" + name, selected = view.cockpit.view === name;
    const showAlert = name === "delivery" && issues > 0;
    const tabLabel = showAlert
      ? "Delivery · " + issues + (issues === 1 ? " issue" : " issues")
      : label;
    tabs.child(stop(view, t, id, h_flex().id(id).role("tab").aria_selected(selected).accessibility_label(tabLabel)
      .h(24).px(10).gap(5).rounded(6).items_center().text_size(12).font_medium().cursor_pointer()
      .text_color(selected ? t.foreground : t.dim).hover(h => h.bg(t.hover))
      .when(selected, el => el.bg(t.selected))
      .child(label)
      .when(showAlert, el => el.child(h_flex().items_center().gap(3).text_size(11).font_semibold().text_color(alertColor)
        .child(svg("mods/delivery-radar/icons/triangle-alert.svg").size(11).flex_none().text_color(alertColor))
        .child(String(issues))))
      .on_click((_, cx) => view.selectView(name, cx))));
  }
  const tool = (id, icon, label, act, disabled = false) => {
    const control = button(t, id, { size: "sm", icon: "mods/delivery-radar/icons/" + icon + ".svg",
      label, act, disabled, hot: view.hot === id }).on_hover(glow(view, id));
    return tip(view, t, id, label, stop(view, t, id, control, radiusOf("sm")), { below: true });
  };
  tree.child(h_flex().id("cockpit-bar").h(32).flex_none().px(8).gap(4).items_center()
    .child(tabs).child(div().flex_1())
    .child(tool("cockpit-refresh", "refresh-cw", refresh, cx => {
      for (const state of configured) if (state.online) view.delivery.refresh(state.host, cx);
      cx.notify();
    }, busy || !configured.length))
    .child(tool("cockpit-settings", "settings", "Settings", setup)));

  const strip = showStrip(view);
  view.listTop = 32 + 32 + (strip ? 40 : 0);
  if (!strip) return;
  const cell = (caption, value, color) => v_flex().flex_1().min_w(0).items_center()
    .child(div().text_size(14).font_semibold().text_color(parseInt(value, 10) > 0 ? color : t.dim).child(String(value)))
    .child(div().text_size(11).truncate().text_color(t.dim).child(caption));
  const stats = h_flex().id("cockpit-strip").flex_none().h(40).px(8).items_center()
    .child(cell("Needs you", model.needsYou.length, t.blocked))
    .child(cell("Working", model.work.length, t.working));
  if (!configured.length) {
    stats.child(stop(view, t, "cockpit-setup", h_flex().id("cockpit-setup").flex_1().flex_grow(2).min_w(0)
      .role("button").accessibility_label("Set up delivery").cursor_pointer().justify_center()
      .text_color(t.accent).text_size(12).child("Set up delivery").on_click((_, cx) => setup(cx))));
  } else {
    const { running, intake } = deliveryCounts(configured);
    stats.child(cell("Trains", running, t.working))
      .child(cell("Intake", intake, t.accent));
  }
  tree.child(stats);
}

function deliveryCounts(configured) {
  let running = 0, intake = 0, unknown = false;
  for (const { snapshot } of configured) {
    if (!snapshot) unknown = true;
    for (const wiki of snapshot?.wikis ?? []) for (const { train, inbox } of wiki.projects) {
      if (train?.state === "running") running++;
      for (const key of intakeFields) {
        if (inbox[key] === null) unknown = true;
        else intake += inbox[key];
      }
    }
  }
  return { running, intake: unknown ? intake ? intake + "+" : "—" : intake };
}

export function cockpitRail(view, model, t) {
  const rail = v_flex().id("cockpit-rail").size_full().items_center().gap(4);
  const cell = (id, icon, name, value, color, target, agent = null) => {
    const enabled = parseInt(value, 10) > 0;
    const hint = enabled ? target : value === "—" ? "Count unavailable" : "None";
    const label = name + " " + value + " · " + hint;
    const ink = enabled ? color : t.dim;
    const control = v_flex().id(id).role("button").accessibility_label(label)
      .size(36).flex_none().items_center().justify_center().rounded(6).text_color(ink)
      .child(svg("mods/delivery-radar/icons/" + icon + ".svg").size(15).text_color(ink))
      .child(div().text_size(11).child(String(value)))
      .on_hover(glow(view, id))
      .when(enabled, el => el.cursor_pointer().hover(h => h.bg(t.hover))
        .on_click((_, cx) => view.activateRail(id, agent, cx)));
    rail.child(tip(view, t, id, label, stop(view, t, id, control), { below: true }));
  };
  cell(railFirst, "triangle-alert", "Needs you", model.needsYou.length, t.blocked, "Show first agent", model.needsYou[0]);
  cell("rail-working", "circle-dashed", "Working", model.work.length, t.working, "Show first agent", model.work[0]);
  const configured = configuredHosts(view);
  if (configured.length) {
    const { running, intake } = deliveryCounts(configured);
    cell("rail-trains", "git-branch", "Trains", running, t.working, "Open Delivery");
    cell("rail-intake", "folder-plus", "Intake", intake, t.accent, "Open Delivery");
  }
  const notice = view.notice;
  if (notice?.live) cell("rail-undo", "undo", "Undo", notice.count, t.accent, notice.action);
  return rail;
}
