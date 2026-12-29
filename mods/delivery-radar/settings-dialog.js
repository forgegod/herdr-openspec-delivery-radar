import { div, svg } from "gpui-kit";
import { Input, InputState, Popup, Radio, RadioGroup, ScrollHandle, Select, h_flex, v_flex } from "gpui-base";
import { closeOverlay, pickFolder, props, run, settings, theme, window } from "herdr";
import { button } from "./button.js";
import { cockpitOptions, cockpitPreferences } from "./cockpit-prefs.js";
import { deliveryPreferences, localWSL, pathProblem, settingsProblem } from "./delivery-settings.js";
import { focusRoot, stop, stopsInit } from "./focus.js";

const fieldNames = { root: "Search path", filter: "Search filter", maxDepth: "Search depth", cliPath: "CLI tool" };
const hostLabel = draft => draft.host ?? "This computer";
const closeSettings = () => closeOverlay(props().overlay);

export function initSettings(view, cx) {
  stopsInit(view, cx, "modal");
  const source = props().cockpitSettings;
  view.cockpit = cockpitPreferences(source.cockpit);
  view.section = "wikis";
  view.settingsScroll = ScrollHandle.new();
  view.machineScroll = ScrollHandle.new();
  view.machineFocus = cx.focus_handle();
  view.machineKeys = cx.focus_handle();
  view.machineOpen = false;
  view.drafts = source.hosts.map(({ host, prefs, status }) => {
    const draft = { host, status, roots: [...prefs.roots], errors: {}, inputs: {} };
    for (const key of Object.keys(fieldNames)) {
      const input = InputState.new({ value: key === "root" ? "" : String(prefs[key]) });
      draft.inputs[key] = input;
      input.on("focus", (_, cx) => {
        view.focusedField = input;
        view.settingsScroll.scroll_to_item(1 + Object.keys(fieldNames).indexOf(key));
        cx.notify();
      });
      input.on("blur", (_, cx) => { if (view.focusedField === input) view.focusedField = null; cx.notify(); });
      input.on("change", (_, cx) => { delete draft.errors[key]; cx.notify(); });
      input.on("submit", (_, cx) => {
        if (key === "root") addFolder(draft, input.value());
        else submitSettings(view);
        cx.notify();
      });
    }
    return draft;
  });
  view.draft = view.drafts.find(d => d.host === source.host) ?? view.drafts[0];
  view.draft.inputs.root.focus();
}

function addFolder(draft, path, picked = false) {
  const error = pathProblem(draft.host, path);
  if (error) draft.errors.root = error;
  else {
    delete draft.errors.root;
    if (!draft.roots.includes(path.trim())) draft.roots.push(path.trim());
    if (!picked) draft.inputs.root.set_value("");
  }
  draft.inputs.root.focus();
}

function submitSettings(view) {
  const hosts = [];
  for (const draft of view.drafts) {
    const { root, filter, maxDepth, cliPath } = draft.inputs;
    const depth = maxDepth.value().trim();
    const prefs = { roots: root.value() ? [...draft.roots, root.value()] : draft.roots,
      filter: filter.value(), maxDepth: /^\d+$/.test(depth) ? Number(depth) : NaN, cliPath: cliPath.value() };
    const issue = settingsProblem(draft.host, prefs);
    if (issue) {
      const [key, message] = issue;
      view.section = "wikis";
      view.draft = draft;
      draft.errors[key] = message;
      draft.inputs[key].focus();
      return;
    }
    hosts.push({ host: draft.host, prefs: deliveryPreferences(prefs) });
  }
  const payload = encodeURIComponent(JSON.stringify({ hosts, cockpit: view.cockpit }));
  closeSettings();
  run("delivery-radar.save-settings:" + payload);
}

function settingsSegments(view, t, names, current, prefix, choose) {
  return h_flex().role("tab_list").gap(2).p(2).rounded(8).bg(t.input).children(names.map((name, i) => {
    const id = prefix + i, selected = i === current;
    return stop(view, t, id, h_flex().id(id).h(28).flex_1().min_w(0).items_center().justify_center()
      .role("tab").aria_selected(selected).accessibility_label(name).cursor_pointer().rounded(6)
      .when(selected, el => el.bg(t.selected)).text_color(selected ? t.foreground : t.dim)
      .child(div().truncate().child(name)).on_click((_, cx) => { choose(i); cx.notify(); }));
  }));
}

function machinePicker(view, t) {
  const drafts = view.drafts, index = drafts.indexOf(view.draft);
  const pick = i => { view.draft = drafts[i]; view.machineOpen = false; };
  if (drafts.length <= 3) return settingsSegments(view, t, drafts.map(hostLabel), index, "machine-", pick);
  const highlight = i => {
    view.machineAt = i;
    view.machineScroll.scroll_to_item(view.machineAt);
  };
  const toggle = open => {
    view.machineOpen = open;
    if (open) highlight(index);
  };
  const select = i => { pick(i); view.machineFocus.focus(); };
  const trigger = stop(view, t, "machine-button", h_flex().id("machine-button").h(32).w_full().items_center()
    .px(10).border(1).rounded(8).border_color(t.border).bg(t.input).cursor_pointer()
    .on_hover(on => { view.overMachine = on; })
    .on_click((_, cx) => {
      toggle(!view.machineOpen);
      (view.machineOpen ? view.machineKeys : view.machineFocus).focus();
      cx.notify();
    })
    .child(div().flex_1().truncate().child(hostLabel(view.draft)))
    .child(svg("mods/delivery-radar/icons/chevron-down.svg").size(14)), 8, { handle: view.machineFocus });
  const list = v_flex().id("machine-list").w(430).max_h(168).overflow_y_scroll().track_scroll(view.machineScroll).bg(t.popover).rounded(8)
    .border_1().border_color(t.border).track_focus(view.machineKeys)
    .on_mouse_down_out((_, cx) => { if (!view.overMachine) { toggle(false); cx.notify(); } })
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space") select(view.machineAt);
      else if (e.key === "down" || e.key === "up")
        highlight((view.machineAt + (e.key === "down" ? 1 : -1) + drafts.length) % drafts.length);
      else return;
      cx.stop_propagation();
      cx.notify();
    })
    .children(drafts.map((draft, i) => h_flex().id("machine-" + i).h(28).flex_none().items_center().px(10)
      .role("list_box_option").aria_selected(i === index).accessibility_label(hostLabel(draft))
      .when(i === view.machineAt, row => row.bg(t.selected).aria_active_descendant())
      .on_hover((on, cx) => { if (on) { view.machineAt = i; cx.notify(); } })
      .on_click((_, cx) => { select(i); cx.notify(); }).child(div().truncate().child(hostLabel(draft)))));
  return Select.new("machine-select").w_full().accessibility_label("Machine").open(view.machineOpen)
    .track_focus(view.machineFocus).content_focus_handle(view.machineKeys)
    .on_open_change((open, cx) => { toggle(open); cx.notify(); })
    .child(Popup.new("machine-popup", trigger).w_full().when(view.machineOpen, el => el.content(list)));
}

function settingsButton(view, t, id, text, action, primary = false) {
  return stop(view, t, id, button(t, id, { text, variant: primary ? "primary" : "outline", size: "default" })
    .cursor_pointer().on_click((_, cx) => { action(cx); cx.notify(); }), 8);
}

const settingsLabel = text => div().text_size(14).font_medium().child(text);
const settingsHelp = (t, text) => div().text_size(12).line_height("16px").text_color(t.muted).child(text);

function wikiFields(view, t, body) {
  const d = view.draft, local = d.host === null, wsl = localWSL(d.host);
  const machine = v_flex().flex_none().gap(6)
    .on_key_up(e => { if (e.key === "tab") view.settingsScroll.scroll_to_item(0); });
  if (view.drafts.length > 1) machine.child(machinePicker(view, t));
  body.child(machine.child(div().text_size(12).text_color(t.muted).truncate().tooltip(d.status).child(d.status)));
  const folders = v_flex().id("folders").flex_none().max_h(120).overflow_y_scroll();
  d.roots.forEach((path, i) => {
    const id = "remove-" + i;
    folders.child(h_flex().h(28).flex_none().items_center().gap(6)
      .child(svg("mods/delivery-radar/icons/folder.svg").size(14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().tooltip(path).child(path))
      .child(stop(view, t, id, button(t, id, { text: "Remove", label: "Remove " + path })
        .on_click((_, cx) => { d.roots.splice(i, 1); delete d.errors.root; cx.notify(); }))));
  });
  const help = {
    root: "Folders that contain your delivery wikis. Subfolders are searched too." +
      (wsl ? " Use Linux paths such as /mnt/c/work in WSL." : local ? "" : " Use paths on the remote machine."),
    filter: "Only folders whose name matches are treated as wikis. * matches any text.",
    maxDepth: "0 checks only the search path(s) listed above. 3 suits most setups. The maximum is 64.",
    cliPath: "Keep delivery-wiki if it runs in a terminal on this machine. Otherwise enter its full path, without arguments." +
      (!local ? " The tool must be installed on the remote machine." : wsl ? " Install delivery-wiki inside WSL."
        : window()?.platform === "windows" ? " For npm on Windows, try delivery-wiki.cmd." : ""),
  };
  for (const [key, label] of Object.entries(fieldNames)) {
    const input = d.inputs[key], error = d.errors[key];
    const group = v_flex().flex_none().gap(6).child(settingsLabel(label));
    if (key === "root" && d.roots.length) group.child(folders);
    const frame = h_flex().id(key + "-frame").h(32).px(10).items_center().rounded(8).bg(t.input).border(1)
      .border_color(error ? t.blocked : view.focusedField === input ? t.accent : t.border)
      .child(Input.new(input).id(key).accessibility_label(label).flex_1().min_w(0).h_full());
    const row = h_flex().gap(8).child(key === "maxDepth" ? frame.w(72) : frame.flex_1().min_w(0));
    if (key === "root") {
      row.child(settingsButton(view, t, "add", "Add", () => addFolder(d, input.value())));
      if (local && !wsl && typeof pickFolder === "function")
        row.child(settingsButton(view, t, "browse", "Browse…", cx => cx.spawn(async cx => {
          const path = await pickFolder().catch(() => null);
          if (path && view.draft === d && view.section === "wikis") { addFolder(d, path, true); cx.notify(); }
        })));
    }
    body.child(group.child(row).child(error
      ? div().id(key + "-error").role("alert").text_size(12).text_color(t.blocked).child(error)
      : settingsHelp(t, help[key])));
  }
}

function displayFields(view, t, body) {
  /** @type {[string, string, string[]][]} */
  const groups = [
    ["trains", "Trains in Overview", ["Active only", "All projects", "Hide"]],
    ["sort", "Sort projects by", ["Needs attention first", "Name"]],
    ["cadence", "Refresh", ["Standard", "Relaxed", "Manual"]],
  ];
  for (const [i, [key, title, labels]] of groups.entries()) {
    const group = RadioGroup.new(key).accessibility_label(title).flex().flex_col().gap(4);
    cockpitOptions[key].forEach((value, i) => {
      const id = key + "-" + value, selected = view.cockpit[key] === value;
      group.child(stop(view, t, id, Radio.new(id).checked(selected).accessibility_label(labels[i])
        .flex().items_center().h(28).gap(8).cursor_pointer()
        .on_change((_, cx) => { view.cockpit[key] = value; cx.notify(); })
        .child(div().size(14).rounded(7).border(selected ? 4 : 1).border_color(selected ? t.accent : t.border))
        .child(labels[i])));
    });
    const section = v_flex().flex_none().gap(6).child(settingsLabel(title)).child(group);
    if (key === "cadence") section.child(settingsHelp(t, {
      standard: "Check active or held trains every 15 seconds, others every minute. Search every 5 minutes.",
      relaxed: "Check active or held trains every minute, others every 150 seconds. Search every 15 minutes.",
      manual: "Check once when the cockpit opens, then use Refresh.",
    }[view.cockpit.cadence]));
    body.child(section.on_key_up(e => { if (e.key === "tab") view.settingsScroll.scroll_to_item(i); }));
  }
  body.child(settingsHelp(t, "Waves, time limits and budgets come from delivery-wiki and can't be changed here.").flex_none());
}

export function settingsDialog(view) {
  const t = theme(), wikis = view.section === "wikis";
  const height = globalThis.window.viewport_size().height / (Number(settings()?.zoom) || 1);
  // Herdr caps dialogs at 85% of the viewport. Reserve room for the fixed header and footer.
  const body = v_flex().id("settings-body").h(Math.min(520, Math.max(0, height * 0.85 - 180))).flex_none()
    .overflow_y_scroll().track_scroll(view.settingsScroll).px(24).py(12).gap(16);
  if (wikis) wikiFields(view, t, body);
  else displayFields(view, t, body);
  return focusRoot(view, v_flex().id("cockpit-settings-dialog").w_full().rounded(16).border(1).border_color(t.border)
    .bg(t.popover).shadow_xl().text_size(14).text_color(t.foreground)
    .on_key_down((e, cx) => {
      if (e.key === "escape" && !view.machineOpen) { cx.stop_propagation(); closeSettings(); }
    })
    .child(v_flex().flex_none().px(24).pt(20).pb(8).gap(12)
      .child(h_flex().items_center().child(div().flex_1().text_size(20).font_semibold().child("Cockpit settings"))
        .child(div().text_size(12).text_color(t.dim).child("Esc")))
      .child(settingsSegments(view, t, ["Delivery wikis", "Display"], wikis ? 0 : 1, "section-", i => {
        view.section = i ? "display" : "wikis";
        view.machineOpen = false;
        view.settingsScroll.scroll_to_item(0);
      })))
    .child(body)
    .child(h_flex().flex_none().px(24).py(16).gap(8).items_center().justify_end().border_t(1).border_color(t.border)
      .child(settingsButton(view, t, "cancel", "Cancel", closeSettings))
      .child(settingsButton(view, t, "save", "Save and refresh", () => submitSettings(view), true))));
}
