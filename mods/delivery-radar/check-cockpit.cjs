const assert = require("node:assert/strict");
const { test } = require("node:test");
const { kit, find, texts, fixture, fleetData, trainFleet, inboxChildren } = require("./check-fixture.cjs");

test("full height board scrolls long fleets and releases its handle", async () => {
  const f = fixture(), data = fleetData();
  f.add("A").focused = true; f.add("B", "working");
  data.wikis = Array.from({ length: 20 }, (_, i) => ({ ...data.wikis[0], vault: "/vault" + i }));
  f.mod.delivery.hosts.get(null).snapshot = { ...data, received_at_ms: f.now };
  f.mod.selectView("delivery", f.cx); f.render();
  const panel = find(f.tree, "delivery-board");
  assert.equal(panel.style.max_h, undefined); assert.ok(panel.style.overflow_y_scroll);
  assert.deepEqual([panel.style.pt, panel.style.pb], [undefined, undefined]);
  assert.equal(find(f.tree, "inbox-list"), null);
  assert.ok(find(panel, "delivery-local-wiki-19-project-1"));
  assert.deepEqual(panel.style.min_h, [0]);
  assert.deepEqual(panel.items.at(-1).style.h, [8]);
  const handle = f.mod.boardScroll;
  assert.equal(panel.style.track_scroll[0], handle);
  assert.ok(texts(panel).includes("This computer"));
  assert.ok(texts(panel).includes("Set up KVM"));
  for (const id of ["delivery-local", "delivery-local-wiki-0"]) {
    const chevron = find(panel, id).items.at(-1);
    assert.deepEqual(chevron.style.size, [12]);
    assert.match(chevron.kind, /chevron-down.svg$/);
  }
  f.context.window = Object.assign(() => ({ platform: "windows", active: true }), f.context.window);
  f.context.settings = () => ({ wsl: true });
  assert.ok(texts(f.render()).includes("This computer · WSL"));
  assert.equal(f.mod.boardScroll, handle);
  await f.mod.close();
  assert.ok(handle.released);
});

test("a sidebar column publishes live order, clears Woke and reveals unless hidden or in Lists", () => {
  const column = { id: "sidebar-lists", type: "column" }, rail = { id: "sidebar", children: [column] };
  const f = fixture({ layout: () => rail, props: () => ({ home: true }) });
  const a = f.add("A"), b = f.add("B", "idle");
  a.focused = true;
  f.label("B", "snoozed", "500");
  f.render();
  a.focused = false; b.focused = true;
  f.tick(); f.render();
  assert.deepEqual(f.order, ["A", "B"]);
  assert.equal(f.state["delivery-radar.rows"].view, "B");
  assert.equal(f.mod.pending.snoozed.B, "");
  assert.ok(find(inboxChildren(f.tree)[f.reveals[0]], "card-B"));
  for (const hidden of [rail, column]) {
    hidden.hidden = true;
    a.focused = !a.focused; b.focused = !b.focused;
    f.render(); f.render();
    hidden.hidden = false;
  }
  column.active = "lists";
  const writes = f.orderWrites;
  f.add("C"); b.focused = false; a.focused = true;
  f.render(); f.tick(); f.render();
  assert.equal(f.reveals.length, 1);
  assert.equal(f.orderWrites, writes);
  assert.equal(f.state["delivery-radar.rows"].view, "B");
});

test("bar controls, refresh eligibility, status values, theme colors and responsive setup", () => {
  const theme = { blocked: "blocked", working: "work", accent: "accent", dim: "dim" };
  const f = fixture({ theme: () => theme });
  f.state["t3.focus"] = "on";
  f.render();
  const bar = find(f.tree, "cockpit-bar"), strip = () => find(f.tree, "cockpit-strip");
  assert.deepEqual(bar.style.h, [32]);
  assert.deepEqual(bar.items[0].style.role, ["tab_list"]);
  assert.deepEqual(find(bar, "cockpit-overview").style.aria_selected, [true]);
  for (const key of ["overview", "delivery", "settings", "refresh"])
    assert.deepEqual(find(bar, "cockpit-" + key).style.tab_index, [0]);
  assert.deepEqual(texts(strip()), ["0", "Needs you", "0", "Working", "Set up delivery"]);
  assert.equal(strip().items[0].handlers.on_click, undefined);
  const refresh = () => find(f.tree, "cockpit-refresh");
  assert.deepEqual(refresh().style.accessibility_label, ["Choose folders in Settings first"]);
  assert.equal(refresh().handlers.on_click, undefined);
  f.event("cockpit-refresh", "on_hover");
  f.event("tip-over-cockpit-refresh", "on_hover"); f.render(f.now + 160);
  assert.ok(texts(f.tree).includes("Choose folders in Settings first"));
  const overlays = [], inputs = f.inputs;
  f.context.openOverlay = spec => overlays.push(spec);
  f.event("cockpit-setup", "on_click"); f.render();
  f.event("cockpit-settings", "on_click");
  assert.equal(overlays.length, 2);
  for (const spec of overlays) {
    assert.equal(spec.kind, "dialog");
    assert.equal(spec.props.cockpitSettings.host, null);
  }
  assert.equal(f.inputs, inputs);
  f.mod.selectView("overview", f.cx);
  f.add("A", "blocked"); f.add("B", "working");
  const client = f.mod.delivery, local = client.hosts.get(null), remote = client.hosts.get("KVM");
  local.prefs.roots = ["/roots"];
  local.snapshot = fleetData("running");
  local.discoveryAt = local.snapshotAt = Infinity;
  local.enabled = true;
  f.render();
  assert.deepEqual(texts(strip()), ["1", "Needs you", "1", "Working", "1", "Trains", "7+", "Intake"]);
  assert.deepEqual(strip().items.map(cell => cell.items[0].style.text_color[0]), ["blocked", "work", "work", "accent"]);
  const projects = local.snapshot.wikis[0].projects;
  projects.shift(); f.render();
  assert.ok(texts(strip()).includes("4+"));
  projects[0].inbox.pending_notes = 0; f.render();
  assert.ok(texts(strip()).includes("—"));
  projects[0].inbox = { incoming: 4, held: 0, pending: 0, pending_notes: 0 }; f.render();
  assert.ok(texts(strip()).includes("4"));
  const calls = [];
  client.refresh = host => calls.push(host);
  f.event("cockpit-refresh", "on_click");
  remote.prefs.roots = ["/roots"];
  remote.busy = "snapshot"; f.render();
  assert.deepEqual(refresh().style.accessibility_label, ["Checking for wikis…"]);
  assert.equal(refresh().handlers.on_click, undefined);
  remote.busy = false; remote.discoveryAt = remote.snapshotAt = Infinity; f.render();
  f.event("cockpit-refresh", "on_click");
  f.context.machines = () => []; f.render(); f.event("cockpit-refresh", "on_click");
  assert.deepEqual(calls, [null, null, "KVM", null]);
  local.prefs.roots = []; f.render();
  assert.ok(texts(strip()).includes("Intake"));
  assert.equal(find(f.tree, "cockpit-setup"), null);
  for (const height of [239, 240]) {
    f.event("delivery-radar-root", "on_size_change", { height, width: 300 }); f.render();
    assert.equal(Boolean(strip()), height === 240);
    assert.equal(f.mod.listTop, height === 240 ? 104 : 64);
  }
});

test("keyboard focus survives cockpit clicks and follows disappearing stops to Search", async () => {
  const f = fixture();
  f.add("A").focused = true;
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  const mode = f.state["t3.focus"];
  assert.ok(mode);
  const watch = f.mod.fs.watch;
  assert.equal(watch.ms, 150);
  const checkFocus = id => {
    f.render();
    for (let i = 0; i < 3; i++) {
      f.now += 150;
      assert.equal(watch.cancelled, false);
      watch.fn(f.cx);
      f.render();
    }
    assert.equal(f.state["t3.focus"], mode);
    assert.equal(f.context.onStop(f.mod), id);
    for (const key of ["overview", "delivery", "settings"])
      assert.deepEqual(find(f.tree, "cockpit-" + key).style.tab_index, [0]);
  };
  let overlay;
  f.context.openOverlay = spec => { overlay = spec; };
  for (const id of ["cockpit-delivery", "cockpit-settings", "cockpit-overview", "cockpit-setup"]) {
    f.context.focusStop(f.mod, id);
    f.event(id, "on_click");
    checkFocus(id);
  }
  const { hosts, cockpit } = overlay.props.cockpitSettings;
  hosts[0].prefs.roots = ["/roots"];
  await f.command("delivery-radar.save-settings:" + encodeURIComponent(JSON.stringify({ hosts, cockpit })));
  checkFocus("inbox-search");
  assert.equal(find(f.tree, "cockpit-setup"), null);

  f.context.focusStop(f.mod, "card-A"); f.tick();
  await f.command("delivery-radar.delivery");
  assert.equal(f.mod.fs.last, null);
  checkFocus("inbox-search");
});

test("view commands preserve top control focus during a query", async () => {
  const f = fixture();
  f.flush(); await f.command("delivery-radar.focus");
  f.mod.inlineInput.set_value("A"); f.mod.changeInline(f.cx); f.render();
  for (const [id, view] of [["inbox-new-space", "delivery"], ["inbox-new-tab", "overview"]]) {
    f.context.focusStop(f.mod, id);
    await f.command("delivery-radar." + view);
    f.render();
    assert.equal(f.context.onStop(f.mod), id);
  }
});

test("view commands leave keyboard focus inside the inline search input", async () => {
  const f = fixture();
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  f.held = null;
  f.mod.inlineInput.heard.focus({}, f.cx);
  await f.command("delivery-radar.delivery");
  assert.equal(f.context.onStop(f.mod), null);
});

test("view commands persist validated choices, preserve publication and restore focus and reveal", async () => {
  const f = fixture(), key = "cockpit.preferences";
  const defaults = { view: "overview", trains: "active", sort: "attention", cadence: "standard" };
  for (const bad of ["{", "null", "[]", '{"view":"bad","trains":false,"sort":1,"cadence":"fast"}']) {
    f.data.set(key, bad);
    assert.deepEqual(kit.plain(f.context.cockpitPreferences()), defaults);
  }
  const prefs = { view: "overview", trains: "off", sort: "name", cadence: "manual" };
  f.mod.cockpit = f.context.saveCockpit(prefs);
  f.data.set("scope", "[]");
  f.add("A").focused = true;
  f.flush(); await f.command("delivery-radar.focus"); f.render();
  f.context.focusStop(f.mod, "card-A"); f.tick();
  assert.equal(f.mod.fs.last, "card-A");
  f.mod.requestReveal("A", f.cx);
  f.mod.hovered = f.mod.details = f.mod.napMenu = "A";
  await f.command("delivery-radar.delivery");
  f.add("B"); f.render();
  for (const name of ["hovered", "details", "napMenu", "motion", "reveal"]) assert.equal(f.mod[name], null);
  assert.deepEqual(JSON.parse(f.data.get(key)), { ...prefs, view: "delivery" });
  assert.equal(f.data.get("scope"), "[]");
  assert.ok(f.state["delivery-radar.rows"].order.includes("B"));
  f.inputFocus = null;
  await f.command("delivery-radar.focus");
  assert.equal(f.inputFocus, f.mod.inlineInput);
  for (const id of ["delivery-board", "inbox-list"]) {
    f.mod.inlineInput.set_value("A"); f.mod.changeInline(f.cx); f.render();
    for (const hidden of ["cockpit-bar", "cockpit-strip", id]) assert.equal(find(f.tree, hidden), null);
    assert.equal(f.mod.clockAt, Infinity);
    assert.ok(find(f.tree, "inbox-search-results"));
    f.mod.clearInline(f.cx); f.render();
    assert.ok(find(f.tree, id));
    if (id === "delivery-board") {
      await f.command("delivery-radar.overview"); f.render();
      assert.ok(find(inboxChildren(f.tree)[f.reveals.at(-1)], "card-A"));
    }
  }
});

test("Overview clocks survive board folding and stop during search", () => {
  const f = fixture(), state = f.mod.delivery.hosts.get(null);
  state.snapshot = trainFleet();
  state.snapshot.wikis[0].projects[0].train.deadline_ms = 9000;
  state.prefs.collapsed = true; state.folded.add("/vault");
  f.render(); f.notified = false; f.now += 1000; f.watches.find(w => w.ms === 1000).fn(f.cx);
  assert.equal(f.notified, true);
  f.mod.inline.query = "A"; f.render(); f.notified = false; f.now += 1000; f.watches.find(w => w.ms === 1000).fn(f.cx);
  assert.equal(f.notified, false);
});

test("Delivery keeps standalone Undo and agent commands available", async () => {
  const f = fixture();
  f.add("A").focused = true; f.flush();
  await f.command("delivery-radar.delivery"); f.render();
  await f.command("delivery-radar.settle"); f.render();
  assert.deepEqual(f.tree.items.at(-1).style.h, [28]);
  f.event("undo-notice-undo", "on_click");
  assert.equal(f.mod.pending.settled.A, "");
  await f.command("delivery-radar.custom-snooze:A:6000"); f.render();
  assert.equal(f.mod.pending.snoozed.A, "6000");
  await f.command("delivery-radar.undo");
  assert.equal(f.mod.pending.snoozed.A, "");
});

for (const zoom of [1, 1.1]) test("scrolled column with trains, reveal, pin reorder, drop and sweep at zoom " + zoom, () => {
  const f = fixture({ settings: () => ({ zoom }), layout: () => ({ id: "sidebar-lists", type: "column" }) });
  f.mod.listScroll.scrollY = 73;
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = fleetData("running");
  const projects = host.snapshot.wikis[0].projects;
  for (const state of ["held", "crashed", "idle", "ready"]) {
    const row = fleetData(state).wikis[0].projects[0];
    row.project = state;
    if (state === "ready") row.budget = { paused: true };
    projects.push(row);
  }
  f.add("X", "blocked");
  f.add("P"); f.add("Q"); f.pins = ["P", "Q"];
  f.add("A"); f.add("B");
  const working = f.add("W", "working");
  f.add("I", "idle"); f.add("N"); f.label("N", "snoozed", "9000");
  f.add("S"); f.label("S", "settled", "500:0");
  f.render();
  const children = inboxChildren(f.tree);
  const trains = find(f.tree, "cockpit-trains");
  assert.ok(children.includes(trains));
  assert.deepEqual(trains.items.map(n => n.style.h[0]), [24, 56, 56, 76, 56]);
  assert.equal(f.mod.trainsH, 268);
  f.event("cockpit-trains", "on_size_change", { height: 260 * zoom });
  f.render();
  assert.equal(f.mod.trainsH, 260);
  const ids = ["card-X", "cockpit-trains", "pinned", "done", "inbox-shelf-start", "working-header",
    "idle-header", "snoozed-header", "settled-header", "active-rest"];
  assert.deepEqual(children.flatMap(n => ids.filter(id => find(n, id))), ids);
  const at = f.mod.motion.at;
  assert.equal(at.get("P").y, at.get("X").y + at.get("X").h + 260 + 24);
  assert.equal(at.get("m:working").y, at.get("B").y + at.get("B").h + 8);
  working.focused = true; f.render(); f.render();
  assert.ok(find(inboxChildren(f.tree)[f.reveals.at(-1)], "card-W"));
  assert.equal(f.mod.workOpen, false);
  const root = "delivery-radar-root";
  const lift = id => {
    f.event(id, "on_mouse_down:left", { local_position: { x: 20, y: 10 * zoom }, bounds: { height: 78 * zoom } });
    f.event(root, "on_mouse_move", { position: { x: 20, y: 300 * zoom }, local_position: { x: 20, y: 300 * zoom } });
    f.render();
  };
  lift("card-Q");
  f.event("pinned", "on_mouse_move"); f.render();
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.landed.y, 290 - 104 + 73);
  assert.deepEqual(f.pins, ["Q", "P"]);
  f.render(f.now + 300);
  lift("card-X");
  f.event("active-rest", "on_mouse_move"); f.render();
  assert.equal(f.mod.drag.target.section, "settled");
  assert.equal(find(f.tree, "badge-settle"), null);
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.pending.settled.X, undefined);
  f.render(f.now + 300);
  lift("card-A");
  f.event("active-rest", "on_mouse_move"); f.render();
  assert.ok(find(f.tree, "badge-settle"));
  f.event(root, "on_mouse_up:left");
  assert.equal(f.mod.landed.y, 259);
  assert.ok(f.mod.pending.settled.A);
  f.mod.hovered = "Q"; f.render(f.now + 300);
  lift("settle-Q");
  f.event("card-P", "on_mouse_move"); f.render();
  f.event(root, "on_mouse_up:left");
  assert.ok(f.mod.pending.settled.P && f.mod.pending.settled.Q);
  assert.deepEqual(f.pins, []);
  f.mod.cockpit.trains = "all";
  projects[0].train.state = "unverified";
  projects.find(p => p.project === "idle").train.state = "unverified";
  projects[0].project = "zulu";
  f.render();
  assert.deepEqual(find(f.tree, "cockpit-trains").items.map(n => n.style.h[0]), [24, 56, 56, 76, 36, 24]);
  assert.equal(f.mod.trainsH, 272);
  projects[1].train = projects[0].train;
  f.render();
  assert.equal(f.mod.trainsH, 292);
  f.mod.cockpit.trains = "off";
  f.render();
  assert.equal(f.mod.trainsH, 0);
  assert.equal(f.mod.trainCount, 0);
  assert.equal(f.mod.trainsLayout, null);
});

test("switching away during motion ignores pending animation timers", () => {
  const f = fixture();
  f.add("A"); f.render();
  f.add("B"); f.render();
  assert.ok(f.mod.motion.step);
  f.event("cockpit-delivery", "on_click");
  f.render(f.now + 250);
  assert.equal(f.mod.motion, null);
  assert.ok(find(f.tree, "delivery-board"));
});
