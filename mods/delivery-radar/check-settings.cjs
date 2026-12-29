const assert = require("node:assert/strict");
const { test } = require("node:test");
const { kit, find, texts, fixture, fleetData, fleetResult, finishFleet } = require("./check-fixture.cjs");

test("delivery settings isolate machines, validate malformed data and persist only preferences", () => {
  const f = fixture(), { loadDelivery, saveDelivery } = f.context;
  const defaults = { roots: [], maxDepth: 3, filter: "*-delivery-wiki", cliPath: "delivery-wiki", collapsed: false };
  assert.deepEqual(kit.plain(loadDelivery(null)), defaults);
  saveDelivery(null, { roots: [" /r ", 5, "/r"], maxDepth: 0, collapsed: true, ...fleetData() });
  saveDelivery("local", { roots: ["Z:\\roots"], maxDepth: 64, cliPath: "tool.cmd" });
  assert.deepEqual(kit.plain(loadDelivery(null)), { ...defaults, roots: ["/r"], maxDepth: 0, collapsed: true });
  assert.equal(loadDelivery("local").maxDepth, 64);
  assert.equal(loadDelivery("local").cliPath, "tool.cmd");
  const key = [...f.data.keys()].find(k => k.endsWith(".null"));
  assert.deepEqual(JSON.parse(f.data.get(key)), kit.plain(loadDelivery(null)));
  for (const raw of ["{", "null", "[]", JSON.stringify({ roots: {}, maxDepth: 65, filter: "a/b", cliPath: 2, collapsed: "yes" })]) {
    f.data.set(key, raw);
    assert.deepEqual(kit.plain(loadDelivery(null)), defaults);
  }
});

function launch(f, host = null) {
  let spec;
  f.context.openOverlay = value => { spec = value; };
  f.context.openSettings(f.mod, host, f.cx);
  return kit.plain(spec.props.cockpitSettings);
}

function dialog(source, platform = "linux", wsl = false) {
  const closed = [], component = { new: id => kit.elements({ args: "all" })().id(id) };
  const f = fixture({
    props: () => ({ cockpitSettings: source, overlay: "settings" }),
    Radio: component, RadioGroup: component,
    closeOverlay: id => closed.push(id), pickFolder: async () => "/picked",
    window: Object.assign(() => ({ platform }), { viewport_size: () => ({ height: 600 }) }),
    settings: () => ({ wsl }), theme: () => ({ blocked: "red", accent: "blue" }),
  });
  f.closed = closed;
  f.click = id => { f.event(id, "on_click"); f.render(); };
  f.render();
  return f;
}

test("Board and command launch an isolated dialog for the chosen machine unless checking", async () => {
  const overlays = [], f = fixture({ openOverlay: spec => overlays.push(spec) });
  f.flush();
  await f.command("delivery-radar.delivery");
  f.render();
  f.mod.hot = f.mod.hovered = "card";
  f.event("delivery-remote-KVM-settings", "on_click");
  assert.equal(f.mod.hot, null);
  assert.equal(f.mod.hovered, null);
  const { props, ...spec } = overlays[0];
  assert.deepEqual(spec, { mod: "delivery-radar", kind: "dialog", frame: "none", width: 480 });
  assert.equal(props.cockpitSettings.host, "KVM");
  assert.equal(dialog(props.cockpitSettings).mod.draft.host, "KVM");
  await f.command("delivery-radar.settings");
  assert.equal(overlays[1].props.cockpitSettings.host, null);
  f.context.checking = () => true;
  await f.command("delivery-radar.settings");
  assert.equal(overlays.length, 2);
});

test("600px modal keeps controls fixed, initializes inputs once, handles Tab and cancels without writes", () => {
  const parent = fixture(), source = launch(parent), before = JSON.stringify(source);
  for (const escape of [true, false]) {
    const f = dialog(source), inputs = f.inputs, root = f.tree;
    assert.equal(inputs, 8);
    assert.ok(f.mod.fs.modal);
    assert.equal(f.jobs.length, 0);
    assert.equal(root.key, "cockpit-settings-dialog");
    assert.deepEqual(root.style.rounded, [16]);
    const [header, body, footer] = root.items;
    assert.ok(header.style.flex_none && footer.style.flex_none && body.style.overflow_y_scroll);
    assert.ok(body.style.h[0] > 300 && body.style.h[0] + 180 <= 600 * 0.85);
    assert.ok(texts(header).includes("Cockpit settings") && texts(header).includes("Esc"));
    assert.deepEqual(texts(footer), ["Cancel", "Save and refresh"]);
    assert.deepEqual(find(root, "save").style.tab_index, [0]);
    f.mod.fs.handles.get("save").focus();
    f.event(root.key, "on_key_up", { key: "tab" });
    assert.equal(f.context.onStop(f.mod), "save");
    f.mod.draft.inputs.root.set_value("/draft"); f.click("add");
    f.click("section-1");
    assert.deepEqual(kit.plain(f.mod.cockpit), { view: "overview", trains: "active", sort: "attention", cadence: "standard" });
    for (const id of ["trains-all", "trains-off", "sort-name", "cadence-relaxed", "cadence-manual"]) {
      f.event(id, "on_change"); f.render();
      assert.deepEqual(find(f.tree, id).style.checked, [true]);
    }
    assert.ok(texts(f.tree).includes("Waves, time limits and budgets come from delivery-wiki and can't be changed here."));
    if (escape) f.event(root.key, "on_key_down", { key: "escape" });
    else f.click("cancel");
    assert.equal(f.inputs, inputs);
    assert.deepEqual(f.closed, ["settings"]);
    assert.deepEqual(f.calls, []);
    assert.equal(f.data.size, 0);
    assert.equal(JSON.stringify(source), before);
  }
});

test("picker, folder list and machine selectors retain edits and show only one-line results", async () => {
  const parent = fixture(), local = parent.mod.delivery.hosts.get(null);
  local.snapshot = { ...fleetData(), received_at_ms: parent.now };
  parent.mod.delivery.hosts.get("KVM").online = false;
  const source = launch(parent), f = dialog(source);
  assert.ok(!JSON.stringify(source).includes("/vault"));
  assert.ok(texts(f.tree).includes("1 wiki · Updated just now"));
  const input = f.mod.draft.inputs.root;
  input.set_value("/pending");
  f.click("browse"); await finishFleet(f); f.render();
  assert.equal(input.value(), "/pending");
  f.context.pickFolder = undefined;
  assert.equal(find(f.render(), "browse"), null);
  for (let i = 0; i < 5; i++) {
    input.set_value("/work/" + i);
    input.heard.submit({}, f.cx);
  }
  f.render();
  const list = find(f.tree, "folders");
  assert.ok(list.style.overflow_y_scroll);
  assert.deepEqual(list.style.max_h, [120]);
  assert.deepEqual(list.items[0].items[1].style.tooltip, ["/picked"]);
  assert.deepEqual(find(list, "remove-0").style.accessibility_label, ["Remove /picked"]);
  f.click("remove-0");
  assert.ok(!texts(f.tree).includes("/picked"));
  input.set_value("/pending");
  f.click("machine-1");
  assert.ok(texts(f.tree).includes("Offline"));
  assert.match(texts(f.tree).join(" "), /remote machine/);
  assert.equal(find(f.tree, "browse"), null);
  f.mod.draft.inputs.root.set_value("D:\\work dir");
  f.click("machine-0");
  assert.equal(f.mod.draft.inputs.root.value(), "/pending");
  assert.equal(f.mod.draft.roots.length, 5);
  source.hosts.push(...["A", "B", "C", "D", "E"].map(host => ({ ...source.hosts[0], host })));
  const many = dialog(source);
  many.click("machine-button");
  const scroll = many.mod.machineScroll;
  assert.equal(find(many.tree, "machine-list").style.track_scroll[0], scroll);
  for (const key of ["up", "down", "down"])
    many.event("machine-list", "on_key_down", { key });
  assert.deepEqual(many.reveals.slice(-4), [0, 6, 0, 1]);
  many.event("machine-list", "on_key_down", { key: "enter" });
  assert.equal(many.mod.draft.host, "KVM");
  many.render();
  many.click("machine-button");
  assert.equal(many.reveals.at(-1), 1);
  await many.mod.close();
  assert.ok(scroll.released);
  source.hosts.length = 1;
  const win = dialog(source, "windows");
  assert.equal(find(win.tree, "machine-0"), null);
  assert.ok(find(win.tree, "browse"));
  const cliPath = String.raw`C:\Program Files\Team - Tools\delivery-wiki.cmd`;
  const prefs = { ...source.hosts[0].prefs, cliPath };
  assert.equal(win.context.settingsProblem(null, prefs), undefined);
  for (const flag of [" -v", " --help", " --root=C:\\wiki"])
    assert.equal(win.context.settingsProblem(null, { ...prefs, cliPath: cliPath + flag })[0], "cliPath");
  assert.match(texts(win.tree).join(" "), /delivery-wiki.cmd/);
});

test("WSL rejects drive and UNC paths, validates hidden drafts and clears accessible errors on edit", () => {
  const f = dialog(launch(fixture()), "windows", true), { inputs } = f.mod.draft;
  assert.equal(find(f.tree, "browse"), null);
  assert.match(texts(f.tree).join(" "), /mnt\/c.*inside WSL/);
  for (const [key, values] of Object.entries({
    root: ["C:\\work", "\\\\server\\share", "//server/share", "\n"],
    filter: ["", "a/b", "a\\b", "x".repeat(257)], maxDepth: ["", "-1", "3.5", "65"],
    cliPath: ["", "delivery-wiki --help", "C:\\bin\\tool", "/bin/tool --help"],
  })) {
    const input = inputs[key], initial = input.value();
    for (const invalid of values) {
      input.set_value(invalid);
      f.click("machine-1"); f.click("section-1"); f.click("save");
      assert.equal(f.mod.draft.host, null);
      assert.equal(f.inputFocus, input);
      assert.deepEqual(find(f.tree, key + "-error").style.role, ["alert"]);
      assert.deepEqual(find(f.tree, key + "-frame").style.border_color, ["red"]);
      input.set_value(initial); input.heard.change({}, f.cx); input.heard.focus({}, f.cx); f.render();
      assert.equal(find(f.tree, key + "-error"), null);
      assert.deepEqual(find(f.tree, key + "-frame").style.border_color, ["blue"]);
    }
  }
  assert.equal(f.closed.length, 0);
  assert.deepEqual(find(f.tree, "maxDepth-frame").style.w, [72]);
  f.click("save");
  assert.deepEqual(f.closed, ["settings"]);
  assert.deepEqual(JSON.parse(decodeURIComponent(f.calls[0][0].split(":")[1])).hosts[0].prefs.roots, []);
});

const saveCommand = payload => "delivery-radar.save-settings:" + encodeURIComponent(JSON.stringify(payload));

test("save round trip applies changed discovery, refreshes unchanged hosts and keeps live state", async () => {
  const calls = [], f = fixture({ exec: async (...args) => { calls.push(kit.plain(args)); return fleetResult(fleetData()); } });
  const client = f.mod.delivery, remote = client.hosts.get("KVM"), local = client.hosts.get(null);
  client.configure("KVM", { roots: ["D:\\work dir"] }, f.cx);
  await finishFleet(f);
  calls.length = 0;
  const overlay = dialog(launch(f), "windows", true), { inputs } = overlay.mod.draft;
  inputs.root.set_value("/mnt/c/work dir"); overlay.click("add");
  inputs.root.set_value("/more"); inputs.filter.set_value("team-*");
  inputs.maxDepth.set_value("0"); inputs.cliPath.set_value("/bin/custom tool");
  overlay.click("section-1");
  for (const id of ["trains-all", "sort-name", "cadence-manual"]) overlay.event(id, "on_change");
  await f.command("delivery-radar.delivery");
  local.prefs.collapsed = remote.prefs.collapsed = true;
  remote.folded.add("/vault");
  const folded = remote.folded, snapshot = remote.snapshot, changes = [];
  for (const method of ["configure", "refresh"]) {
    const original = client[method];
    client[method] = (...args) => { changes.push([method, args[0]]); return original(...args); };
  }
  overlay.click("save");
  assert.deepEqual(overlay.closed, ["settings"]);
  const [[command]] = overlay.calls;
  assert.match(command, /^delivery-radar\.save-settings:%7B/);
  const payload = JSON.parse(decodeURIComponent(command.split(":")[1]));
  assert.deepEqual(Object.keys(payload), ["hosts", "cockpit"]);
  assert.equal(payload.cockpit.view, "overview");
  await f.command(command);
  assert.deepEqual(changes, [["configure", null], ["refresh", "KVM"]]);
  assert.equal(remote.snapshot, snapshot);
  assert.equal(remote.folded, folded);
  assert.ok(folded.has("/vault") && local.prefs.collapsed && remote.prefs.collapsed);
  assert.deepEqual(kit.plain(f.mod.cockpit), { view: "delivery", trains: "all", sort: "name", cadence: "manual" });
  assert.deepEqual(kit.plain(f.context.cockpitPreferences()), kit.plain(f.mod.cockpit));
  assert.deepEqual(calls, [
    ["/bin/custom tool", ["fleet-status", "--root", "/mnt/c/work dir", "--root", "/more", "--filter", "team-*", "--max-depth", "0", "--json"], { on: null, timeout: 10000 }],
    ["delivery-wiki", ["fleet-status", "--root", "D:\\work dir", "--filter", "*-delivery-wiki", "--max-depth", "3", "--json"], { on: "KVM", timeout: 10000 }],
  ]);
  assert.ok(![...f.data.values()].some(s => /vault|budget|team-delivery-wiki/.test(s)));
  await finishFleet(f);
  await f.command("delivery-radar.refresh");
  assert.deepEqual(changes.slice(2), [["refresh", null], ["refresh", "KVM"]]);
});

test("reject malformed settings atomically and keep listening", async () => {
  const f = fixture(), { hosts, cockpit } = launch(f);
  f.flush();
  hosts[0].prefs.roots = ["/changed"];
  for (const command of ["delivery-radar.save-settings:%", "delivery-radar.save-settings:bad", ...[
    null, {}, { hosts }, { hosts: [], cockpit }, { hosts, cockpit: { ...cockpit, cadence: "fast" } },
    ...[null, hosts[0], { host: "unknown" }, { host: "KVM", prefs: {} },
      { host: "KVM", prefs: { ...hosts[1].prefs, roots: [3] } },
      { host: "KVM", prefs: { ...hosts[1].prefs, maxDepth: "3" } },
    ].map(entry => ({ hosts: [hosts[0], entry], cockpit })),
  ].map(saveCommand)]) await f.command(command);
  assert.equal(f.data.size, 0);
  assert.deepEqual(kit.plain(f.mod.delivery.hosts.get(null).prefs.roots), []);
  await f.command("delivery-radar.delivery");
  assert.equal(f.mod.cockpit.view, "delivery");
});

for (const [mode, active, idle, discovery, retry] of [
  ["standard", 15000, 60000, 300000, 60000],
  ["relaxed", 60000, 150000, 900000, 150000],
  ["manual", Infinity, Infinity, Infinity, Infinity],
]) {
  test(mode + " deadlines on success, failed discovery and failed active/idle snapshots", async () => {
    for (const train of ["held", "running", "idle"]) {
      let result = { code: 127 };
      const calls = [], f = fixture({ exec: async (...args) => { calls.push(kit.plain(args)); return result; } });
      const client = f.mod.delivery, state = client.hosts.get(null), interval = train === "idle" ? idle : active;
      const tick = async ms => { f.now += ms; f.tick(); await finishFleet(f); };
      client.setCadence(mode);
      client.configure(null, { roots: ["/work"] }, f.cx);
      await finishFleet(f);
      assert.equal(state.error, "delivery-wiki not found · Check the command in Settings");
      assert.equal(state.discoveryAt, f.now + retry);
      await tick(mode === "manual" ? 1e7 : retry - 1);
      assert.equal(calls.length, 1);
      result = fleetResult(fleetData(train));
      if (mode === "manual") client.refresh(null, f.cx);
      await tick(1);
      assert.equal(calls.length, 2);
      assert.equal(state.snapshotAt, f.now + interval);
      assert.equal(state.discoveryAt, f.now + discovery);
      const retained = state.snapshot;
      result = { code: 1, stderr: "timeout" };
      await tick(mode === "manual" ? 1e7 : interval - 1);
      assert.equal(calls.length, 2);
      if (mode === "manual") { f.hidden = true; await tick(1); f.hidden = false; }
      await tick(1);
      assert.deepEqual(calls[2], ["delivery-wiki", ["fleet-status", "--vault", "/vault", "--json"], { on: null, timeout: 6000 }]);
      assert.equal(state.snapshot, retained);
      assert.equal(state.error, "timeout");
      assert.equal(state.snapshotAt, f.now + interval);
      await tick(mode === "manual" ? 1e7 : interval - 1);
      assert.equal(calls.length, 3);
    }
  });

  test(mode + " respects hidden, minimized, offline and unconfigured hosts", async () => {
    let online = false, minimized = true, count = 0;
    const f = fixture({
      machines: () => [{ name: "KVM", layout: online ? "ready" : "offline" }],
      window: () => ({ minimized, visible: !minimized }),
      exec: async () => { count++; return fleetResult(fleetData()); },
    });
    const client = f.mod.delivery;
    const tick = async () => { f.now += 1e6; f.tick(); await finishFleet(f); };
    client.setCadence(mode);
    client.configure("KVM", { roots: ["/work"] }, f.cx);
    await tick(); minimized = false; await tick();
    f.hidden = true; online = true; await tick();
    f.hidden = false; minimized = true; await tick();
    assert.equal(count, 0);
    minimized = false; await tick();
    assert.equal(count, 1);
    online = false; await tick(); online = true; await tick();
    assert.equal(count, mode === "manual" ? 1 : 2);
    client.configure("KVM", { roots: [] }, f.cx);
    await tick();
    assert.equal(count, mode === "manual" ? 1 : 2);
  });
}

test("cadence changes reschedule retained results and coalesce in-flight refreshes", async () => {
  const requests = [], f = fixture({ exec: () => new Promise(resolve => requests.push(resolve)) });
  const client = f.mod.delivery, state = client.hosts.get(null);
  client.configure(null, { roots: ["/root"] }, f.cx);
  f.flush();
  client.setCadence("manual"); client.refresh(null, f.cx);
  requests[0](fleetResult(fleetData("held"))); await finishFleet(f);
  assert.equal(state.snapshotAt, Infinity);
  state.folded.add("/vault");
  const snapshot = state.snapshot;
  client.setCadence("relaxed");
  assert.equal(state.snapshotAt, f.now + 60000);
  assert.equal(state.discoveryAt, f.now + 900000);
  f.now += 15000; client.setCadence("standard"); f.tick(); f.flush();
  assert.equal(state.busy, "snapshot");
  client.setCadence("manual");
  client.refresh(null, f.cx); client.refresh(null, f.cx);
  requests[1]({ code: 1 }); await finishFleet(f); f.flush();
  assert.equal(state.snapshot, snapshot);
  assert.ok(state.folded.has("/vault"));
  assert.equal(state.busy, "discovery");
  requests[2]({ code: 1 }); await finishFleet(f);
  f.now += 1e6; f.tick(); f.flush();
  assert.equal(requests.length, 3);
});
