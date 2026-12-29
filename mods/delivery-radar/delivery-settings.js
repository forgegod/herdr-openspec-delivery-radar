import { div } from "gpui-kit";
import { Input, InputState, h_flex, v_flex } from "gpui-base";
import { pickFolder, settings, window } from "herdr";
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

export function deliveryEditor(prefs) {
  const input = value => InputState.new({ value: String(value) });
  const editor = { ...prefs, focused: null, root: input(""), filter: input(prefs.filter),
    maxDepth: input(prefs.maxDepth), cliPath: input(prefs.cliPath) };
  for (const field of [editor.root, editor.filter, editor.maxDepth, editor.cliPath]) {
    field.on("focus", () => { editor.focused = field; });
    field.on("blur", () => { if (editor.focused === field) editor.focused = null; });
  }
  return editor;
}

export function openSettings(view, host, cx) {
  if (view.editing?.host === host) return;
  view.clearBody();
  const state = view.delivery.hosts.get(host);
  state.editor = deliveryEditor(state.prefs);
  view.editing = state;
  cx.notify();
}

export function drawDeliverySettings(view, t) {
  const state = view.editing, client = view.delivery;
  const id = "delivery-" + (state.host === null ? "local" : "remote-" + state.host);
  const panel = v_flex().id("delivery-settings").flex_1().min_h(0).px(8).text_size(12).text_color(t.foreground)
    .overflow_y_scroll().track_scroll(view.settingsScroll);
  panel.child(h_flex().h(32).flex_none().items_center()
    .child(div().flex_1().min_w(0).truncate().child(state.host ?? "This computer"))
    .child(deliveryButton(id + "-settings", "Cancel", (_, cx) => view.selectView(view.cockpit.view, cx))));
  const { host, editor } = state;
  const wsl = window()?.platform === "windows" && settings()?.wsl;
  const line = () => h_flex().flex_none().items_center().gap(4).h(28);
  const field = key => Input.new(editor[key]).id(id + "-" + key).flex_1().min_w(0).h_full();
  const add = () => {
    editor.roots = deliveryPreferences({ roots: [...editor.roots, editor.root.value()] }).roots;
    editor.root.set_value("");
  };
  editor.roots.forEach((root, i) => panel.child(line()
    .child(div().flex_1().min_w(0).truncate().tooltip(root).child(root))
    .child(deliveryButton(id + "-remove-" + i, "Remove", (_, cx) => {
      editor.roots = editor.roots.filter(r => r !== root);
      cx.notify();
    }))));
  const root = line().child(host === null && wsl ? "Distro path" : "Root").child(field("root"))
    .child(deliveryButton(id + "-add", "Add", (_, cx) => { add(); cx.notify(); }));
  if (host === null && !wsl && typeof pickFolder === "function") {
    root.child(deliveryButton(id + "-browse", "Browse", (_, cx) => cx.spawn(async cx => {
      const path = await pickFolder().catch(() => null);
      if (path && state.editor === editor) { editor.root.set_value(path); add(); cx.notify(); }
    })));
  }
  panel.child(root);
  for (const [key, label] of [["filter", "Filter"], ["maxDepth", "Depth (0–64)"], ["cliPath", "CLI path"]])
    panel.child(line().child(label).child(field(key)));
  if (editor.error) panel.child(line().child(editor.error));
  panel.child(line().child(deliveryButton(id + "-save", "Save & Refresh", (_, cx) => {
    const depth = editor.maxDepth.value().trim(), filter = editor.filter.value().trim();
    if (!/^\d+$/.test(depth) || Number(depth) > 64) editor.error = "Enter a depth from 0 to 64";
    else if (!filter || filter.length > 256 || /[\\/]/.test(filter)) editor.error = "Enter a basename filter";
    else {
      add();
      view.selectView(view.cockpit.view, cx);
      client.configure(host, { ...state.prefs, roots: editor.roots, filter, maxDepth: Number(depth), cliPath: editor.cliPath.value() }, cx);
    }
    cx.notify();
  })));
  return panel.child(div().flex_none().h(8));
}
