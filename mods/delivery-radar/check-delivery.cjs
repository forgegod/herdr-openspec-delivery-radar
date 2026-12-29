const assert = require("node:assert/strict");
const { test } = require("node:test");
const { kit, find, texts, holding, fixture, fleetData, fleetResult, finishFleet, trainFleet } = require("./check-fixture.cjs");

test("delivery batches per host, coalesces requests, queues discovery and rejects obsolete or closed completions", async () => {
  const calls = [], f = fixture({ exec: (cmd, args, opts) => new Promise(resolve => calls.push({ cmd, args, opts, resolve })) });
  const client = f.mod.delivery, local = client.hosts.get(null), remote = client.hosts.get("KVM");
  for (const host of client.hosts.keys()) client.configure(host, { roots: ["/r"] }, f.cx);
  f.flush(); client.refresh(null, f.cx); f.flush();
  assert.equal(calls.length, 2);
  const data = fleetData("held");
  data.wikis.push({ vault: "/second", alias: "/second", projects: [] });
  calls[0].resolve(fleetResult(data)); await finishFleet(f);
  assert.equal(remote.busy, "discovery");
  f.now += 15000; f.tick(); f.flush();
  assert.deepEqual(kit.plain(calls[2].args), ["fleet-status", "--vault", "/vault", "--vault", "/second", "--json"]);
  assert.deepEqual(kit.plain(calls[2].opts), { on: null, timeout: 6000 });
  for (let i = 0; i < 3; i++) client.refresh(null, f.cx);
  assert.equal(calls.length, 3);
  calls[2].resolve(fleetResult(data)); await finishFleet(f); f.flush();
  assert.equal(calls[3].args[1], "--root");
  client.configure(null, { roots: ["/new"] }, f.cx);
  assert.equal(local.snapshot, null);
  calls[3].resolve(fleetResult(data)); await finishFleet(f); f.flush();
  assert.equal(local.snapshot, null);
  assert.equal(calls[4].args[2], "/new");
  await f.mod.close();
  calls[4].resolve(fleetResult(data)); calls[1].resolve(fleetResult(data)); await finishFleet(f);
  assert.equal(local.snapshot, null); assert.equal(remote.snapshot, null);
  assert.equal(client.hosts.size, 0);
});

test("delivery checks startup, visibility at scheduling and launch, resume, idle and five-minute discovery", async () => {
  let visible = false, checking = false, hidden = false, online = true, f;
  const calls = []; f = fixture({
    localStorage: { getItem: key => key === "delivery.preferences." + JSON.stringify("KVM") ? '{"roots":["/r"]}' : null, setItem() {} },
    window: () => ({ visible, active: false }), checking: () => checking,
    machines: () => [{ name: "KVM", layout: online ? "ready" : "unavailable" }],
    layout: () => ({ id: "sidebar", hidden: f?.hidden, children: [{ id: "sidebar-lists", hidden, active: f?.mode }] }),
    exec: async (_, args) => { calls.push(args[1]); return fleetResult(fleetData()); },
  });
  const client = f.mod.delivery, state = client.hosts.get("KVM");
  await finishFleet(f);
  const tick = async ms => { f.now += ms; f.tick(); await finishFleet(f); };
  client.refresh("KVM", f.cx); await tick(1000);
  visible = true; checking = true; await tick(1000);
  checking = false; hidden = true; await tick(1000);
  hidden = false; f.hidden = true; await tick(1000);
  f.hidden = false; f.mode = "lists"; await tick(1000);
  assert.equal(calls.length, 0); assert.ok(!state.busy);
  f.mode = "inbox"; f.tick(); visible = false; await finishFleet(f);
  assert.equal(calls.length, 0);
  visible = true; await tick(0);
  assert.deepEqual(calls, ["--root"]);
  await tick(59999); assert.equal(calls.length, 1);
  await tick(1); assert.equal(calls[1], "--vault");
  visible = false; await tick(1000); visible = true; await tick(1000);
  assert.equal(calls[2], "--vault");
  online = false; await tick(60000); assert.equal(state.online, false);
  assert.equal(calls.length, 3);
  online = true; await tick(178000); assert.equal(calls[3], "--root");
  visible = false; client.refresh("KVM", f.cx); await tick(1);
  visible = true; await tick(1); assert.equal(calls[4], "--root");
});

test("delivery isolates bad responses, labels missing CLI, retains stale evidence on timeout and recovers", async () => {
  let result = fleetResult(fleetData("running", 0));
  const f = fixture({ exec: async (_, args, { on }) => {
    if (on) throw Error("spawn delivery-wiki ENOENT");
    if (result instanceof Error) throw result;
    return result;
  } });
  const client = f.mod.delivery, local = client.hosts.get(null);
  for (const host of client.hosts.keys()) client.configure(host, { roots: ["/r"] }, f.cx);
  await finishFleet(f); f.render();
  f.mod.selectView("delivery", f.cx); f.render();
  assert.ok(texts(f.tree).some(s => /CLI not found.*Settings/.test(s)));
  const first = local.snapshot;
  assert.equal(first.received_at_ms, f.now);
  const bad = fleetData(); bad.wikis[0].projects[0].lanes.now = "0";
  const malformed = trainFleet(); malformed.wikis[0].projects[0].budget.signals[1].cap = 0;
  for (result of [{ code: 0, stdout: "{" }, fleetResult({ ...fleetData(), schema_version: 2 }), fleetResult(bad), fleetResult(malformed), Error("timeout")]) {
    f.now += 15000; f.tick(); await finishFleet(f);
    assert.equal(local.snapshot, first); assert.ok(local.error);
  }
  f.render(first.received_at_ms + 179999); assert.equal(local.stale, false);
  f.render(first.received_at_ms + 180000); assert.ok(texts(f.tree).some(s => /Stale · Observed 1970/.test(s)));
  result = fleetResult(fleetData("idle", 4102444800000)); await finishFleet(f); f.render();
  assert.equal(local.error, null); assert.equal(local.stale, false);
  assert.ok(texts(f.tree).some(s => /Observed 2100/.test(s)));
  f.render(f.now + 180000); assert.equal(local.stale, true);
});

test("wiki and project intake share exact totals, lower bounds and diagnostic precedence", () => {
  const { deliveryIntake, deliveryReason } = fixture().context;
  const { wikis: [wiki], diagnostics } = fleetData(), [target, other] = wiki.projects;
  assert.equal(deliveryIntake(wiki, diagnostics).label, "7+");
  assert.equal(deliveryIntake(wiki, diagnostics, [target]).label, "3");
  const lower = deliveryIntake(wiki, diagnostics, [other]);
  assert.equal(lower.label, "4+");
  assert.match(lower.tooltip, /incoming Other bus target.*held Other bus target.*pending_notes 4/);
  other.inbox.pending_notes = 0;
  assert.equal(deliveryIntake(wiki, diagnostics, [other]).label, "—");
  other.inbox.pending_notes = null;
  diagnostics.push({ vault: wiki.vault, project: "foo", field: "records_root", reason: "No records" });
  const missing = deliveryIntake(wiki, diagnostics, [other]);
  assert.equal(missing.label, "—"); assert.match(missing.tooltip, /No records/);
  for (const p of wiki.projects) for (const key in p.inbox) p.inbox[key] = 0;
  assert.equal(deliveryIntake(wiki, diagnostics).label, "0");
  const reason = key => deliveryReason(diagnostics, wiki.vault, "wiki", key);
  assert.equal(reason("pending"), "Unavailable");
  const add = (field, project = null) => diagnostics.unshift({ vault: wiki.vault, project, field, reason: field + " failed" });
  add("bindings"); assert.equal(reason("pending_notes"), "bindings failed");
  add("bus"); assert.equal(reason("incoming"), "bus failed");
  add("pending", "wiki"); assert.equal(reason("held"), "pending failed");
  add("held", "wiki"); assert.equal(reason("held"), "held failed"); assert.equal(reason("pending"), "pending failed");
  add("records_root", "wiki"); assert.equal(reason("pending_notes"), "records_root failed");
  add("pending_notes", "wiki"); assert.equal(reason("pending_notes"), "pending_notes failed");
});

test("delivery role recognition and ordered project association are host and component scoped", () => {
  const { deliveryMatch } = fixture().context, { wikis } = fleetData();
  const driver = { role: "driver" }, supervisor = { role: "supervisor" };
  const match = (fields, space = {}, list = wikis) => deliveryMatch({ machine: null, labels: driver, ...fields }, space, null, list);
  assert.equal(match({ cwd: "/vault/projects/foo/sub", labels: { ...driver, project: "wiki" } }).project, "foo");
  assert.equal(match({ cwd: "/vault/projects/food" }), null);
  assert.equal(match({ cwd: "/vault2/projects/foo" }), null);
  assert.equal(match({ cwd: "/vault/projects/foo", machine: "remote" }), null);
  assert.equal(match({ labels: { project: "foo", change: "wiki-something-01abc" }, name: "work_DRIVER-2", cwd: "/product" }, { name: "wiki" }).project, "foo");
  for (const name of ["driver supervisor", "driverless", "driver-driver", "work"]) {
    assert.equal(match({ name, labels: { project: "foo", change: "supervisor" } }), null);
  }
  assert.equal(match({ name: "driver", labels: { change: "wiki" }, cwd: "/product" }), null);
  assert.equal(match({ name: "SUPERVISOR", labels: {}, cwd: "/vault" }), null);
  assert.equal(match({ name: "driver", labels: {}, title: "foo" }, { name: "wiki" }), null);
  assert.equal(match({ tab: "t" }, { tabs: [{ id: "t", title: "foo" }] }).project, "foo");
  assert.equal(match({ cwd: "/product" }, { name: "foo" }).project, "foo");
  assert.equal(match({ title: "foo" }, {}, [...wikis, { ...wikis[0], vault: "/another" }]), null);
  assert.equal(match({ cwd: "/vault/", labels: supervisor }).project, null);
  assert.equal(match({ cwd: "/vault" }), null);
  wikis[0].projects.pop();
  assert.equal(match({ cwd: "/vault" }).project, "wiki");
  assert.equal(match({ cwd: "/vault/other" }), null);
});

test("delivery cards and navigation share unambiguous in-memory links, including shared root Supervisors", () => {
  const spaces = [{ id: "s1", name: "One", tabs: [], machine: null }];
  let executions = 0;
  const f = fixture({ spaces: () => spaces, exec: () => { executions++; } });
  const state = f.mod.delivery.hosts.get(null);
  state.snapshot = { ...fleetData(), received_at_ms: f.now };
  const add = (id, fields) => { f.add(id); Object.assign(f.terms.at(-1), { machine: null }, fields); };
  add("S", { cwd: "/vault", labels: { role: "supervisor" } });
  add("D", { cwd: "/external", name: "Driver", labels: { project: "foo", change: "wiki-something-01abc" } });
  add("U", { cwd: "/external", name: "Driver", labels: { change: "foo" } });
  f.render();
  assert.ok(holding(find(f.tree, "card-S"), "team-delivery-wiki"));
  assert.ok(holding(find(f.tree, "card-D"), "foo"));
  assert.equal(holding(find(f.tree, "card-U"), "foo"), null);
  f.mod.selectView("delivery", f.cx); f.render();
  const wiki = "delivery-local-wiki-0", row = wiki + "-project-1";
  assert.ok(texts(f.tree).includes("team-delivery-wiki · Intake 7+ ⚠"));
  assert.ok(texts(find(f.tree, row)).includes("foo · Intake 4+"));
  assert.ok(texts(find(f.tree, row)).includes("Incoming —  Pending —  Held —  Notes 4"));
  assert.ok(texts(find(f.tree, row)).includes("Now 1  Next 2  Later —  Parked 0"));
  assert.ok(kit.walk(find(f.tree, row)).some(n => n.style.tooltip?.[0].includes("Other bus target")));
  assert.ok(kit.walk(find(f.tree, wiki + "-project-0")).some(n => n.style.tooltip?.[0].includes("Missing lane")));
  f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.pop()), ["agent.focus", { terminal: "S" }]);
  f.mod.selectView("overview", f.cx);
  add("S2", { cwd: "/vault", labels: { role: "supervisor" } }); f.render();
  assert.equal(holding(find(f.tree, "card-S"), "team-delivery-wiki"), null);
  f.mod.selectView("delivery", f.cx); f.render();
  assert.equal(find(f.tree, wiki + "-project-0").handlers.on_click, undefined);
  f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.pop()), ["space.select", { id: "s1" }]);
  spaces.push({ id: "s2", machine: null, name: "foo", tabs: [] }); f.render();
  assert.equal(find(f.tree, row).handlers.on_click, undefined);
  f.terms[0].cwd = "/vault/projects/foo"; f.render(); f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.pop()), ["agent.focus", { terminal: "S" }]);
  f.event(wiki, "on_click"); f.render(); assert.equal(find(f.tree, row), null);
  f.event("delivery-local", "on_click"); f.render(); assert.equal(find(f.tree, wiki), null);
  assert.equal(f.context.loadDelivery(null).collapsed, true);
  assert.equal(executions, 0);
});

test("delivery starts from saved roots, avoids empty snapshots and stops when roots are removed", async () => {
  const calls = [];
  const f = fixture({
    localStorage: { getItem: key => key === "delivery.preferences.null" ? '{"roots":["/root"]}' : null, setItem() {} },
    exec: async (_, args) => { calls.push(args[1]); return fleetResult({ ...fleetData(), wikis: [], diagnostics: [] }); },
  });
  await finishFleet(f);
  assert.deepEqual(calls, ["--root"]);
  f.render(f.now + 60000); await finishFleet(f);
  f.mod.selectView("delivery", f.cx); f.render();
  assert.ok(texts(f.tree).includes("No wikis found"));
  assert.equal(calls.length, 1);
  f.render(f.now + 240000); await finishFleet(f);
  assert.deepEqual(calls, ["--root", "--root"]);
  f.mod.delivery.configure(null, { roots: [] }, f.cx);
  f.render(f.now + 300000); await finishFleet(f);
  assert.equal(calls.length, 2);
  assert.equal(f.mod.delivery.hosts.get(null).snapshot, null);
});

test("delivery keeps local discovery ready even with an unavailable local layout", async () => {
  const calls = [];
  const f = fixture({
    machines: () => [{ name: null, layout: "unavailable" }],
    exec: async (_, args, options) => { calls.push([options.on, args[1]]); return fleetResult(fleetData()); },
  });
  f.mod.delivery.configure(null, { roots: ["/root"] }, f.cx);
  await finishFleet(f);
  assert.deepEqual(calls, [[null, "--root"]]);
});

test("delivery distinguishes a missing CLI from failures inside the CLI", async () => {
  const missing = "CLI not found · Check CLI path in Settings";
  for (const [result, expected, cliPath = "custom-tool"] of [
    [{ code: 127 }, missing],
    [Object.assign(Error("launch failed"), { code: "ENOENT" }), missing],
    [Error("spawn custom-tool ENOENT"), missing],
    [Error('Failed to start "/my tools/wiki": No such file or directory'), missing, "/my tools/wiki"],
    [Error('Failed to start "delivery-wiki": program not found'), missing, "delivery-wiki"],
    [Error("Failed to start delivery-wiki: The system cannot find the file specified"), missing, "delivery-wiki"],
    [Error("spawn other-tool ENOENT"), "spawn other-tool ENOENT"],
    [{ code: 1, stderr: "Cannot find module config" }, "Cannot find module config"],
    [{ code: 1, stderr: "spawn custom-tool ENOENT" }, "spawn custom-tool ENOENT"],
  ]) {
    const f = fixture({ exec: async () => { if (result instanceof Error) throw result; return result; } });
    f.mod.delivery.configure(null, { roots: ["/root"], cliPath }, f.cx);
    await finishFleet(f);
    assert.equal(f.mod.delivery.hosts.get(null).error, expected);
  }
});

test("delivery folds Windows drive and UNC paths but respects POSIX case", () => {
  const { deliveryMatch } = fixture().context, { wikis } = fleetData();
  const match = (vault, cwd) => deliveryMatch({ machine: null, cwd, labels: { role: "driver" } },
    {}, null, [{ ...wikis[0], vault }]);
  assert.equal(match("c:\\Work\\vault", "C:\\work\\Vault\\Projects\\FOO").project, "foo");
  assert.equal(match("\\\\Server\\Share", "//server/share/projects/foo").project, "foo");
  assert.equal(match("/tmp/Vault", "/tmp/vault/projects/foo"), null);
});

test("delivery infers hosts for local cards, space and Supervisor focus, and remote addresses", () => {
  const spaces = [{ id: "s1", name: "One", tabs: [] }];
  const f = fixture({ spaces: () => spaces });
  for (const host of [null, "KVM"]) f.mod.delivery.hosts.get(host).snapshot = { ...fleetData(), received_at_ms: f.now };
  f.add("A");
  Object.assign(f.terms[0], { cwd: "/vault/projects/foo", labels: { role: "driver" } });
  const row = "delivery-local-wiki-0-project-1";
  f.render();
  assert.ok(holding(find(f.tree, "card-A"), "foo"));
  f.mod.selectView("delivery", f.cx); f.render();
  f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.pop()), ["space.select", { id: "s1" }]);
  f.terms[0].labels.role = "supervisor";
  f.render(); f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.pop()), ["agent.focus", { terminal: "A" }]);

  const terminal = { ...f.terms[0], address: "KVM/t1" };
  const links = f.context.deliveryLinks(f.mod.delivery.hosts, { all: [terminal], every: [], sp: [] });
  assert.equal(links.get(terminal.address).wiki, f.mod.delivery.hosts.get("KVM").snapshot.wikis[0]);
  assert.equal(f.context.resolveAgentContext(terminal, { machine: "KVM" }, links).label, "foo");
  assert.equal(f.context.resolveAgentContext(terminal, spaces[0], links), null);
});

test("fleet validates nullable train and rolling budget evidence without coercion", () => {
  const { parseFleet } = fixture().context;
  for (const state of ["running", "held", "ready", "crashed", "ended", "idle", "unverified"]) {
    const data = trainFleet(state);
    assert.deepEqual(kit.plain(parseFleet(JSON.stringify(data)).wikis), data.wikis);
  }
  const nullable = fleetData();
  nullable.wikis[0].projects[0].train.paused = null;
  assert.deepEqual(kit.plain(parseFleet(JSON.stringify(nullable)).wikis), nullable.wikis);
  for (const [path, invalid] of Object.entries({
    train: [{}], budget: [{}], "train.state": ["unknown", null], "train.reason": [" ", 1],
    "train.paused": [0], "train.wave": [-1, "0"], "train.max_waves": [0, 1.5],
    "train.waves_remaining": [-1], "train.deadline_ms": [0.5, 1e17, "0"],
    "budget.paused": [null, 1], "budget.signals": [null, {}, [null]],
    "budget.daily_usd.used": [null, -1], "budget.weekly_usd.cap": [0, "4"],
    "budget.signals.0.window": ["month"], "budget.signals.0.metric": ["time"],
    "budget.signals.0.level": ["ok"], "budget.signals.0.used": [null, -1],
    "budget.signals.0.cap": [null, 0], "budget.signals.0.percentage": ["80", -1],
  })) for (const value of [undefined, ...invalid]) {
    const data = trainFleet(), keys = path.split("."), field = keys.pop();
    keys.reduce((obj, key) => obj[key], data.wikis[0].projects[0])[field] = value;
    assert.throws(() => parseFleet(JSON.stringify(data)), /Invalid fleet-status/, path);
  }
});

test("delivery rows distinguish train state, pause, zero, unavailable values and budget signals", () => {
  const f = fixture(), host = f.mod.delivery.hosts.get(null);
  f.mod.selectView("delivery", f.cx); f.render();
  for (const state of ["running", "held", "ready", "crashed", "ended", "idle", "unverified"]) {
    host.snapshot = trainFleet(state);
    f.render();
    assert.ok(texts(f.tree).includes("Train " + state));
  }
  const data = host.snapshot = trainFleet(), p = data.wikis[0].projects[0];
  const row = () => find(f.render(), "delivery-local-wiki-0-project-0");
  const tip = text => holding(row(), text).style.tooltip[0];
  assert.equal(tip("Train running"), "runner.lock");
  for (const label of ["Paused yes", "W0 · 0/10w · 0m00s", "Budget paused", "daily USD $0.00 / —",
    "weekly USD $8.25 / $10.00", "weekly usd warning $8.25 / $10.00 82.5%", "daily runs paused 5 / 4 125%"])
    assert.equal(tip(label).startsWith(label), true, label);
  p.budget.signals.pop();
  assert.ok(!texts(row()).some(s => s.includes("runs")));
  p.train = { ...fleetData("unverified").wikis[0].projects[0].train, paused: null };
  p.budget = null;
  data.diagnostics = ["bus", "bindings", "records_root", "budget", "runner.lock", "train", "grant", "paused"]
    .map(field => ({ vault: "/vault", project: ["bus", "bindings"].includes(field) ? null : "wiki", field, reason: field }));
  assert.ok(texts(row()).includes("W— · —/—w · —"));
  assert.equal(tip("Train unverified"), "grant");
  assert.equal(tip("Paused —"), "paused");
  assert.equal(tip("Budget —"), "budget");
  data.diagnostics.pop();
  assert.equal(tip("Paused —"), "grant");
  p.train.reason = "grant";
  assert.equal(tip("Train unverified"), "grant");
  p.train = null;
  for (const expected of ["grant", "train", "runner.lock"]) {
    assert.equal(tip("Train —"), expected);
    data.diagnostics.pop();
  }
  data.diagnostics.pop();
  for (const expected of ["records_root", "bindings", "Unavailable"]) {
    for (const label of ["Train —", "Paused —", "Budget —"]) assert.equal(tip(label), expected);
    data.diagnostics.pop();
  }
});

test("delivery countdown rounds up, carries minutes and warns only below one fifth of known waves", () => {
  const { deliveryCountdown, deliveryWaveWarning } = fixture().context;
  for (const [ms, text] of [[null, "—"], [-1, "0m00s"], [0, "0m00s"], [1, "0m01s"], [60001, "1m01s"],
    [3599000, "59m59s"], [3600000, "1h00m"], [3600001, "1h01m"], [7199999, "2h00m"]]) {
    const clock = deliveryCountdown(ms, 0);
    assert.equal(clock.text, text);
    if (ms > 0) {
      assert.equal(deliveryCountdown(ms, clock.next - 1).text, text);
      assert.notEqual(deliveryCountdown(ms, clock.next).text, text);
    } else assert.equal(clock.next, Infinity);
  }
  for (const [left, max, expected] of [[0, 0, false], [0, null, false], [null, 10, false], [2, 10, false],
    [1, 10, true], [0, 10, true]]) {
    assert.equal(deliveryWaveWarning({ waves_remaining: left, max_waves: max }), expected);
  }
});

test("delivery ticks only for changed expanded clocks, resume after search and stop on expiry without polling", () => {
  let checking = false, visible = true, hidden = false, calls = 0;
  const f = fixture({ machines: () => [], checking: () => checking, exec: () => { calls++; } });
  f.context.window = Object.assign(() => ({ active: false, visible }), f.context.window);
  f.context.layout = () => ({ id: "sidebar", hidden: f.hidden, children: [{ id: "sidebar-lists", active: f.mode, hidden }] });
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = trainFleet();
  const train = host.snapshot.wikis[0].projects[0].train;
  const tick = (ms, expected) => {
    f.now += ms;
    f.notified = false;
    f.watches.find(w => w.ms === 1000).fn(f.cx);
    assert.equal(f.notified, expected);
  };
  f.mod.selectView("delivery", f.cx); f.render();
  train.deadline_ms = f.now + 3605000;
  f.render(); tick(4000, false); tick(1000, true);
  f.render(); tick(1000, true);
  train.deadline_ms = f.now + 30000;
  for (const guard of [v => checking = v, v => visible = !v, v => f.hidden = v, v => hidden = v,
    v => f.mode = v ? "lists" : "inbox", v => host.prefs.collapsed = v,
    v => v ? host.folded.add("/vault") : host.folded.delete("/vault"), v => f.mod.inline.query = v ? "foo" : ""]) {
    f.render(); guard(true); tick(1000, false); guard(false); tick(0, true);
  }
  f.mod.inline.query = "foo"; f.render(); tick(2000, false);
  f.mod.inline.query = "";
  assert.ok(texts(f.render()).includes("W0 · 0/10w · 0m20s"));
  tick(20000, true);
  assert.ok(texts(f.render()).includes("W0 · 0/10w · 0m00s"));
  tick(1000, false);
  assert.equal(calls, 0);
});

test("Supervisor names are anchored, role-aware and scoped to live terminals on the project host", () => {
  const { deliveryMatch } = fixture().context, { wikis } = fleetData();
  const match = (name, fields = {}) => deliveryMatch({ name, machine: "KVM", state: "live",
    cwd: "/vault/projects/foo", ...fields }, {}, "KVM", wikis);
  for (const name of ["supervisor-1", "SUP-2"]) assert.equal(match(name).role, "supervisor");
  for (const name of ["support-1", "other-supervisor-1", "sup-driver-1", "supervisor-driver-1"])
    assert.equal(match(name), null);
  assert.equal(match("sup-1", { labels: { role: "driver" } }).role, "driver");
  for (const fields of [{ state: "ended" }, { machine: null }, { cwd: "/vault" }, { cwd: "/vault/projects/Foo" }])
    assert.equal(match("sup-1", fields), null);
  for (const vault of ["D:/Work", "//Server/Share"]) {
    wikis[0].vault = vault;
    assert.equal(match("sup-1", { cwd: vault.toLowerCase().replaceAll("/", "\\") + "\\Projects\\FOO" }).project, "foo");
  }
});

test("Focus Supervisor isolates events, resolves each tier and preserves the row's space fallback", () => {
  const spaces = [{ id: "s1", name: "Local", folder: "/vault/projects/foo", tabs: [] }, { id: "remote", name: "foo", machine: "KVM", tabs: [] }];
  const f = fixture({ spaces: () => spaces });
  for (const host of [null, "KVM"]) f.mod.delivery.hosts.get(host).snapshot = fleetData();
  const row = "delivery-local-wiki-0-project-1";
  f.mod.selectView("delivery", f.cx); f.render();
  const click = (expected, tip, id = row) => {
    const button = find(f.render(), id + "-supervisor");
    assert.equal(button.style.accessibility_label[0], "Focus Supervisor");
    assert.match(button.style.tooltip[0], tip);
    let stopped = 0;
    const cx = { stop_propagation() { stopped++; } };
    kit.fire(button, "on_mouse_down:left", {}, cx);
    kit.fire(button, "on_click", {}, cx);
    assert.equal(stopped, 2);
    assert.deepEqual(kit.plain(f.calls.splice(0)), expected ? [expected] : []);
  };
  const space = ["space.select", { id: "s1" }];
  click(space, /matching space/);
  spaces.push({ id: "second", name: "foo", tabs: [] });
  click(null, /unique matching space/);
  spaces.pop();
  const add = (address, cwd, machine = null, state = "live") => {
    f.add(address);
    Object.assign(f.terms.at(-1), { machine, cwd, state, labels: { role: "supervisor" } });
  };
  add("old", "/vault/projects/foo", null, "ended");
  add("KVM/S", "/vault/projects/foo", "KVM");
  click(space, /matching space/);
  click(["agent.focus", { terminal: "KVM/S" }], /live Supervisor/, "delivery-remote-KVM-wiki-0-project-1");
  add("shared", "/vault");
  click(["agent.focus", { terminal: "shared" }], /live Supervisor/);
  add("other", "/vault");
  click(null, /Multiple live Supervisors/);
  f.event(row, "on_click");
  assert.deepEqual(kit.plain(f.calls.splice(0)), [space]);
  add("project", "/vault/projects/foo");
  click(["agent.focus", { terminal: "project" }], /live Supervisor/);
  add("duplicate", "/vault/projects/foo");
  click(null, /Multiple live Supervisors/);
});
