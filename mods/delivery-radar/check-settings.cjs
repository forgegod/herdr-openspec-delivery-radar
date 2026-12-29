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

test("delivery settings use a local picker only outside Windows WSL and accept literal remote paths", async () => {
  const calls = [], f = fixture({ pickFolder: async () => "/picked", exec: async (...args) => { calls.push(args); return fleetResult(fleetData()); } });
  const click = key => { f.render(); f.event(key, "on_click"); f.render(); };
  click("cockpit-delivery");
  click("delivery-local-settings");
  click("delivery-local-browse"); await finishFleet(f); f.render();
  assert.ok(texts(f.tree).includes("/picked"));
  click("delivery-local-remove-0");
  assert.ok(!texts(f.tree).includes("/picked"));
  click("delivery-local-settings");
  click("delivery-remote-KVM-settings");
  assert.equal(find(f.tree, "delivery-remote-KVM-browse"), null);
  click("delivery-remote-KVM-settings");
  click("delivery-local-settings");
  const win = f.context.window;
  f.context.window = Object.assign(() => ({ platform: "windows" }), win);
  f.context.settings = () => ({ wsl: true });
  f.render();
  assert.equal(find(f.tree, "delivery-local-browse"), null);
  assert.ok(texts(f.tree).includes("Distro path"));
  const editor = f.mod.delivery.hosts.get(null).editor;
  editor.root.set_value("/distro root"); click("delivery-local-add");
  editor.root.set_value("/more"); editor.cliPath.set_value("/bin/custom tool"); editor.filter.set_value("team-*");
  editor.maxDepth.set_value("65"); click("delivery-local-save");
  assert.equal(calls.length, 0);
  editor.maxDepth.set_value("0"); click("delivery-local-save");
  click("delivery-remote-KVM-settings");
  f.mod.delivery.hosts.get("KVM").editor.root.set_value("D:\\work dir");
  click("delivery-remote-KVM-save"); await finishFleet(f);
  assert.deepEqual(kit.plain(calls), [
    ["/bin/custom tool", ["fleet-status", "--root", "/distro root", "--root", "/more", "--filter", "team-*", "--max-depth", "0", "--json"], { on: null, timeout: 10000 }],
    ["delivery-wiki", ["fleet-status", "--root", "D:\\work dir", "--filter", "*-delivery-wiki", "--max-depth", "3", "--json"], { on: "KVM", timeout: 10000 }],
  ]);
  assert.ok(![...f.data.values()].some(s => s.includes("team-delivery-wiki")));
});

test("delivery settings hold keyboard mode only while an open input has focus", () => {
  const f = fixture();
  f.render();
  f.event("cockpit-delivery", "on_click"); f.render();
  for (const close of ["settings", "save"]) {
    f.event("delivery-local-settings", "on_click"); f.render();
    const editor = f.mod.delivery.hosts.get(null).editor;
    for (const key of ["root", "filter", "maxDepth", "cliPath"]) {
      editor[key].heard.focus({}, f.cx);
      assert.ok(f.mod.fs.hold());
      editor[key].heard.blur({}, f.cx);
      assert.ok(!f.mod.fs.hold());
    }
    editor.root.heard.focus({}, f.cx);
    f.event("delivery-local-" + close, "on_click"); f.render();
    assert.ok(!f.mod.fs.hold());
  }
});
