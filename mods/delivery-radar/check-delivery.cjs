const vm = require("node:vm");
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
  assert.ok(texts(f.tree).includes(vm.runInContext("missingCli", f.context)));
  const first = local.snapshot;
  assert.equal(first.received_at_ms, f.now);
  const bad = fleetData(); bad.wikis[0].projects[0].lanes.now = "0";
  const malformed = trainFleet(); malformed.wikis[0].projects[0].budget.signals[1].cap = 0;
  for (result of [{ code: 0, stdout: "{" }, fleetResult({ ...fleetData(), schema_version: 2 }), fleetResult(bad), fleetResult(malformed), Error("timeout")]) {
    f.now += 15000; f.tick(); await finishFleet(f);
    assert.equal(local.snapshot, first); assert.ok(local.error);
  }
  f.render(first.received_at_ms + 179999); assert.equal(local.stale, false);
  f.render(first.received_at_ms + 180000); assert.ok(holding(f.tree, "Stale · updated 3m ago").style.tooltip[0].startsWith("1970"));
  result = fleetResult(fleetData("idle", 4102444800000)); await finishFleet(f); f.render();
  assert.equal(local.error, null); assert.equal(local.stale, false);
  assert.ok(holding(f.tree, "Updated just now").style.tooltip[0].startsWith("2100"));
  f.render(f.now + 180000); assert.equal(local.stale, true);
});

test("wiki and project intake share exact totals, lower bounds and diagnostic precedence", () => {
  const { deliveryIntake, deliveryReason } = fixture().context;
  const { wikis: [wiki], diagnostics } = fleetData(), [target, other] = wiki.projects;
  assert.equal(deliveryIntake(wiki, diagnostics).label, "7+");
  assert.equal(deliveryIntake(wiki, diagnostics, [target]).label, "3");
  const lower = deliveryIntake(wiki, diagnostics, [other]);
  assert.equal(lower.label, "4+");
  assert.match(lower.tooltip, /incoming —, pending —, held —, pending_notes 4/);
  assert.equal(lower.tooltip.match(/Other bus target/g).length, 1);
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

test("shared bus evidence appears once per tooltip and never explains missing notes or lanes", () => {
  const f = fixture(), { parseFleet, deliveryIntake, deliveryReason } = f.context;
  const data = fleetData(), [wiki] = data.wikis;
  wiki.projects[0].inbox = { ...wiki.projects[1].inbox, pending_notes: 0 };
  wiki.projects[0].train.reason = "no-grant";
  data.diagnostics = [];
  const host = f.mod.delivery.hosts.get(null);
  f.mod.selectView("delivery", f.cx);
  const render = () => {
    host.snapshot = parseFleet(JSON.stringify(data));
    return find(f.render(), "delivery-local-wiki-0");
  };
  const clean = render();
  assert.deepEqual(texts(clean), ["team-delivery-wiki", "2 projects", "Intake 4+"]);
  assert.doesNotMatch(clean.style.tooltip[0], /Bus not configured|Unavailable/);
  assert.match(clean.style.tooltip[0], /2 projects · incoming —, pending —, held —, pending_notes 4/);
  const row = find(f.tree, "delivery-local-wiki-0-project-0");
  assert.ok(kit.walk(row).some(n => n.style.tooltip?.[0].includes("pending_notes 0")));
  data.diagnostics.push({ vault: wiki.vault, project: null, field: "bus", reason: "Redirected or missing directory" });
  const header = render();
  assert.ok(texts(header).includes("1 issue"));
  for (const tip of [header.style.tooltip[0], ...wiki.projects.map(p => deliveryIntake(wiki, data.diagnostics, [p]).tooltip)])
    assert.equal(tip.match(/Redirected or missing directory/g).length, 1);
  for (const field of ["later", "pending_notes"])
    assert.equal(deliveryReason(data.diagnostics, wiki.vault, "wiki", field), "Unavailable");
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
  const header = find(f.tree, wiki);
  assert.deepEqual(texts(header), ["team-delivery-wiki", "2 projects", "Intake 7+", "1 issue"]);
  assert.deepEqual(header.style.h, [28]);
  assert.match(header.style.tooltip[0], /Missing lane/);
  assert.ok(kit.walk(header).some(n => n.kind.endsWith("triangle-alert.svg")));
  assert.ok(texts(find(f.tree, row)).includes("foo"));
  assert.ok(texts(find(f.tree, row)).includes("Intake 4+ · Incoming —  Pending —  Held —  Notes 4"));
  assert.deepEqual(texts(find(f.tree, row)).slice(-10, -2), ["Now", "1", "Next", "2", "Later", "—", "Parked", "0"]);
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
  assert.ok(texts(f.tree).includes("Looked for *-delivery-wiki in /root · depth 3"));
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
  const missing = vm.runInContext("missingCli", fixture().context);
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
    assert.ok(texts(f.tree).includes(state[0].toUpperCase() + state.slice(1)));
  }
  const data = host.snapshot = trainFleet(), p = data.wikis[0].projects[0];
  const row = () => find(f.render(), "delivery-local-wiki-0-project-0");
  const tip = text => holding(row(), text).style.tooltip[0];
  assert.equal(tip("Running"), "runner.lock");
  for (const label of ["Paused", "0", "0 of 10", "Budget paused", "Day $0.00 · no cap",
    "Week $8.25 / $10.00", "weekly usd warning $8.25 / $10.00 82.5%", "daily runs paused 5 / 4 125%"])
    assert.equal(tip(label).startsWith(label), true, label);
  p.budget.signals.pop();
  assert.ok(!texts(row()).some(s => s.includes("runs")));
  p.train = { ...fleetData("unverified").wikis[0].projects[0].train, paused: null };
  p.budget = null;
  data.diagnostics = ["bus", "bindings", "records_root", "budget", "runner.lock", "train", "grant", "paused"]
    .map(field => ({ vault: "/vault", project: ["bus", "bindings"].includes(field) ? null : "wiki", field, reason: field }));
  assert.equal(texts(row()).filter(s => s === "—").length, 4);
  const source = tip => tip.split(" · ").at(-1);
  assert.deepEqual(kit.walk(row()).filter(n => n.items.includes("—")).map(n => source(n.style.tooltip[0])),
    ["grant", "grant", "The train reported no wall-time limit.", "bindings"]);
  const [bindings] = data.diagnostics.splice(1, 1);
  assert.equal(kit.walk(row()).filter(n => n.items.includes("—")).at(-1).style.tooltip[0], "Unavailable");
  data.diagnostics.splice(1, 0, bindings);
  assert.equal(source(tip("Unverified")), "grant");
  assert.equal(source(tip("Paused —")), "paused");
  assert.equal(source(tip("No budget data")), "budget");
  data.diagnostics.pop();
  assert.equal(source(tip("Paused —")), "grant");
  p.train.reason = "grant";
  assert.equal(source(tip("Unverified")), "grant");
  p.train = null;
  for (const expected of ["grant", "train", "runner.lock"]) {
    assert.equal(source(tip("—")), expected);
    data.diagnostics.pop();
  }
  data.diagnostics.pop();
  for (const expected of ["records_root", "bindings", "Unavailable"]) {
    for (const label of ["—", "Paused —", "No budget data"]) {
      if (expected === "Unavailable" && label === "—") assert.match(tip(label), /grant\.json.*runner\.lock/);
      else assert.equal(source(tip(label)), expected);
    }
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
  assert.ok(texts(f.render()).includes("0m20s"));
  tick(20000, true);
  assert.ok(texts(f.render()).includes("0m00s"));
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

test("attention ranks state, pause, warning and name ties without conflating the 20% boundary", () => {
  const { deliveryRank, deliveryOrder } = fixture().context;
  const rank = (state, train = {}, budget) => deliveryRank({ train: { state, ...train }, budget });
  for (const [state, expected] of Object.entries({ crashed: 0, held: 1, running: 4, ready: 5, ended: 6, idle: 7, unverified: 8 }))
    assert.equal(rank(state), expected);
  assert.equal(deliveryRank({ train: null }), 8);
  assert.equal(rank("running", { paused: true }), 2);
  assert.equal(rank("ready", {}, { paused: true }), 2);
  assert.equal(rank("held", {}, { paused: true }), 1);
  for (const level of ["warning", "paused"])
    assert.equal(rank("running", {}, { signals: [{ level }] }), 3);
  assert.equal(rank("running", { waves_remaining: 2, max_waves: 10 }), 4);
  assert.equal(rank("running", { waves_remaining: 1, max_waves: 10 }), 3);
  assert.ok(deliveryOrder({ project: "a" }, { project: "b" }) < 0);
});

for (const sort of ["attention", "name"]) test("Overview caps across hosts and Delivery orders each wiki by " + sort, () => {
  const f = fixture();
  f.mod.cockpit.sort = sort;
  const project = (name, state) => {
    const p = fleetData(state).wikis[0].projects[0];
    p.project = name;
    p.train.deadline_ms = f.now + 245000;
    return p;
  };
  const wiki = (vault, ...projects) => ({ vault, alias: vault, projects });
  const a = wiki("/a", project("Alpha", "running"), project("Zulu", "crashed"), project("Beta", "idle"));
  const b = wiki("/b", project("Delta", "running"), project("Echo", "held"));
  const c = wiki("/c", project("Foxtrot", "running"), project("Victor", "crashed"));
  const local = f.mod.delivery.hosts.get(null), remote = f.mod.delivery.hosts.get("KVM");
  local.snapshot = { ...fleetData(), wikis: [a, b] };
  remote.snapshot = { ...fleetData(), wikis: [c] };
  const names = () => Array.from({ length: 4 }, (_, i) => texts(find(f.tree, "cockpit-train-" + i))[0]);
  for (const [mode, extra] of [["active", 2], ["all", 3]]) {
    f.mod.cockpit.trains = mode;
    f.render();
    assert.deepEqual(names(), ["Victor", "Zulu", "Echo", "Alpha"]);
    assert.ok(texts(f.tree).includes("Show " + extra + " more in Delivery"));
    assert.deepEqual(Array.from(f.mod.deliveryClocks, entry => entry.wiki.vault), ["/c", "/a", "/b", "/a"]);
    assert.match(find(f.tree, "cockpit-train-0").style.tooltip[0], /KVM.*c.*Victor/);
  }
  f.event("cockpit-trains-more", "on_click");
  f.render();
  assert.equal(f.mod.cockpit.view, "delivery");
  for (const [id, first, urgent] of [["local-wiki-0", "Alpha", "Zulu"], ["local-wiki-1", "Delta", "Echo"],
    ["remote-KVM-wiki-0", "Foxtrot", "Victor"]]) {
    const items = find(f.tree, "delivery-board").items;
    const start = items.findIndex(n => n.key === "delivery-" + id);
    assert.equal(texts(items[start + 1])[0], sort === "name" ? first : urgent);
  }
  assert.equal(f.mod.deliveryClocks.length, 7);
  f.event("delivery-local-wiki-0", "on_click"); f.render();
  assert.equal(f.mod.deliveryClocks.length, 4);
  assert.equal(a.projects[0].project, "Alpha");
});

test("compact wave facts, pause evidence, budget priorities, strip totals and focus", () => {
  const f = fixture({ spaces: () => [{ id: "s1", name: "wiki", tabs: [] }],
    theme: () => ({ ansi1: "#ff0000", blocked: "#ffff00" }) });
  const host = f.mod.delivery.hosts.get(null);
  host.prefs.roots = ["/root"];
  const data = host.snapshot = trainFleet(), p = data.wikis[0].projects[0];
  Object.assign(p.train, { wave: 3, waves_remaining: 1, paused: null, deadline_ms: f.now + 245000 });
  data.diagnostics.push({ vault: "/vault", project: "wiki", field: "paused", reason: "Unknown grant" });
  const card = () => find(f.render(), "cockpit-train-0");
  assert.deepEqual(texts(card()), ["wiki", "Running", "Paused —", "Wave 3", "1 of 10 left", "4m05s left",
    "daily runs paused 5 / 4 125%"]);
  assert.match(holding(card(), "Paused —").style.tooltip[0], /regenerate.*Unknown grant$/);
  let stopped = 0;
  kit.fire(card(), "on_click", {}, { stop_propagation() { stopped++; } });
  assert.equal(stopped, 1);
  assert.deepEqual(kit.plain(f.calls.pop()), ["space.select", { id: "s1" }]);
  const { signals } = p.budget;
  signals[0].percentage = 200;
  signals.push({ ...signals[1], window: "weekly" });
  assert.match(texts(card()).at(-1), /^daily runs paused/);
  signals[2].percentage++;
  assert.match(texts(card()).at(-1), /^weekly runs paused/);
  signals.length = 1;
  p.budget.paused = true;
  const pausedCard = card();
  const warning = "Budget paused · weekly usd warning $8.25 / $10.00 200%";
  assert.equal(texts(pausedCard).at(-1), warning);
  assert.equal(holding(pausedCard, warning).style.text_color[0], "#ff0000");
  p.budget.paused = false;
  assert.match(texts(card()).at(-1), /^weekly usd warning/);
  signals.length = 0;
  p.budget.daily_usd = { used: 2, cap: 3 };
  assert.equal(texts(card()).at(-1), "Week $8.25 / $10.00");
  p.budget.daily_usd.cap = p.budget.weekly_usd.cap = null;
  assert.equal(texts(card()).at(-1), "Day $2.00 · Week $8.25");
  p.train = fleetData("running").wikis[0].projects[0].train;
  assert.ok(texts(card()).includes("No wave data"));
  f.mod.cockpit.trains = "off";
  p.inbox = { incoming: 0, pending: 0, held: 0, pending_notes: 0 };
  const strip = () => texts(find(f.render(), "cockpit-strip")).slice(-4);
  assert.deepEqual(strip(), ["1", "Trains", "4+", "Intake"]);
  assert.equal(card(), null);
  assert.equal(f.mod.deliveryClocks.length, 0);
  data.wikis[0].projects[1].inbox.pending_notes = null;
  assert.equal(strip()[2], "—");
  data.wikis[0].projects.pop();
  assert.equal(strip()[2], "0");
});

test("wave and budget gauges clamp independently and keep deadline and cap explanations", () => {
  const f = fixture({ theme: () => ({ working: "#00ff00", blocked: "#ffff00", ansi1: "#ff0000" }) });
  const data = f.mod.delivery.hosts.get(null).snapshot = trainFleet(), p = data.wikis[0].projects[0];
  f.mod.selectView("delivery", f.cx);
  const id = "delivery-local-wiki-0-project-0";
  const gauge = key => find(f.render(), id + "-" + key)?.style;
  for (const [left, max, width, color] of [[0, 10, "0%", "#ffff00"], [1, 10, "10%", "#ffff00"],
    [2, 10, "20%", "#00ff00"], [12, 10, "100%", "#00ff00"], [null, 10, "0%", "#00ff00"], [3, null, "0%", "#00ff00"]]) {
    Object.assign(p.train, { waves_remaining: left, max_waves: max });
    const bar = gauge("waves");
    assert.deepEqual([bar.h[0], bar.w[0], bar.bg[0], bar.transition[0]], [4, width, color, "width"]);
  }
  assert.equal(gauge("weekly").w[0], "82.5%");
  assert.equal(gauge("weekly").bg[0], "#ffff00");
  assert.equal(holding(f.tree, "daily runs paused 5 / 4 125%").style.text_color[0], "#ff0000");
  assert.equal(gauge("daily"), undefined);
  assert.match(holding(f.tree, "Day $0.00 · no cap").style.tooltip[0], /run cap/);
  assert.equal(holding(f.tree, "0m00s").style.tooltip[0], new Date(0).toISOString());
  p.train.deadline_ms = null;
  p.budget.weekly_usd.used = 15;
  assert.equal(gauge("weekly").w[0], "100%");
  assert.ok(kit.walk(f.tree).some(n => n.style.tooltip?.[0] === "The train reported no wall-time limit."));
});

test("per-machine onboarding, local collapse recovery, errors and host-specific settings", () => {
  const machines = [{ name: "KVM", layout: "ready" }, { name: "Lab", layout: "ready" }];
  const f = fixture({ machines: () => machines });
  const local = f.mod.delivery.hosts.get(null), remote = f.mod.delivery.hosts.get("KVM");
  f.mod.selectView("delivery", f.cx);
  const calls = [];
  f.context.openSettings = (view, host, cx) => {
    assert.equal(view, f.mod); assert.equal(cx, f.cx); calls.push(host);
  };
  const setup = (id, host, label) => {
    assert.ok(texts(find(f.render(), id)).includes(label));
    f.event(id, "on_click");
    assert.equal(calls.pop(), host);
  };
  setup("delivery-local-settings", null, "Choose folders…");
  assert.ok(texts(f.tree).includes("Track your delivery trains"));
  assert.ok(texts(f.tree).includes("This computer · POSIX"));
  f.context.window = Object.assign(() => ({ platform: "windows", active: true }), f.context.window);
  for (const wsl of [false, true]) {
    f.context.settings = () => ({ wsl });
    assert.ok(texts(f.render()).includes("This computer · " + (wsl ? "WSL" : "Native Windows")));
  }
  for (const configured of [false, true]) {
    if (configured) {
      local.prefs = f.context.saveDelivery(null, { roots: ["/root"], collapsed: true });
      local.snapshot = fleetData();
    }
    for (const { name } of machines) setup("delivery-remote-" + name + "-settings", name, "Set up " + name);
    assert.equal(find(f.tree, "delivery-local"), null);
  }
  assert.equal(f.context.loadDelivery(null).collapsed, false);
  assert.equal(local.prefs.collapsed, false);
  assert.ok(find(f.tree, "delivery-local-wiki-0"));
  machines[0].layout = "offline";
  assert.ok(texts(f.render()).includes("Offline"));
  assert.ok(find(f.tree, "delivery-remote-KVM"));
  assert.equal(find(f.tree, "delivery-local"), null);
  machines[0].layout = "ready";
  remote.prefs.roots = ["/remote"];
  remote.snapshot = fleetData();
  setup("delivery-local-settings", null, "Settings");
  setup("delivery-remote-KVM-settings", "KVM", "Settings");
  local.prefs.roots = [];
  assert.ok(find(f.render(), "delivery-remote-KVM"));
  for (const [state, id] of [[local, "delivery-local"], [remote, "delivery-remote-KVM"]]) {
    state.error = vm.runInContext("missingCli", f.context);
    setup(id + "-open-settings", state.host, "Open settings");
    assert.ok(texts(f.tree).includes("delivery-wiki was not found on " + (state.host ?? "This computer")));
    assert.ok(find(f.tree, id + "-wiki-0"));
    state.error = "Timed out";
    assert.ok(texts(f.render()).includes("Timed out"));
    assert.ok(find(f.tree, id + "-wiki-0"));
  }
});

test("received-time freshness wakes offline at minute boundaries without polling or hidden clocks", () => {
  const f = fixture(), state = f.mod.delivery.hosts.get("KVM");
  const start = f.now;
  state.snapshot = { ...fleetData(), received_at_ms: start };
  state.folded.add("/vault");
  f.context.machines = () => [];
  f.mod.selectView("delivery", f.cx);
  for (const [minutes, label] of [[0, "Updated just now"], [1, "Updated 1m ago"],
    [3, "Stale · updated 3m ago"], [4, "Stale · updated 4m ago"]]) {
    const now = start + minutes * 60000;
    assert.equal(holding(f.render(now), label).style.tooltip[0], new Date(42).toISOString());
    assert.ok(texts(f.tree).includes("Offline"));
    assert.equal(f.mod.deliveryClocks.length, 1);
    const [clock] = f.mod.deliveryClocks;
    assert.deepEqual(Object.keys(clock), ["next", "state", "wiki"]);
    assert.equal(clock.state, state);
    assert.equal(clock.wiki.vault, "__freshness__");
    assert.equal(clock.next, now + 60000);
    f.now = clock.next; f.notified = false;
    f.watches.find(w => w.ms === 1000).fn(f.cx);
    assert.equal(f.notified, true);
  }
  state.prefs.collapsed = true;
  f.render(); assert.equal(f.mod.deliveryClocks.length, 0);
  state.prefs.collapsed = false;
  f.hidden = true;
  f.render(); assert.equal(f.mod.deliveryClocks.length, 0);
  f.hidden = false;
  f.mod.selectView("overview", f.cx);
  f.render(); assert.equal(f.mod.deliveryClocks.length, 0);
});

test("Tab replenishes keyboard stops beyond the initial pool on long boards", () => {
  const f = fixture(), data = fleetData();
  data.wikis = Array.from({ length: 70 }, (_, i) => ({ ...data.wikis[0], vault: "/" + i }));
  f.mod.delivery.hosts.get(null).snapshot = data;
  f.mod.selectView("delivery", f.cx);
  f.context.enter(f.mod, f.cx, "cockpit-delivery");
  f.render();
  const last = "delivery-local-wiki-69";
  assert.equal(find(f.tree, last).style.tab_index, undefined);
  f.event("delivery-radar-root", "on_key_up", { key: "tab" });
  f.render();
  f.event("delivery-radar-root", "on_key_up", { key: "tab" });
  assert.deepEqual(find(f.render(), last).style.tab_index, [0]);
  assert.ok(f.mod.fs.handles.size > 64);
});

test("parsed interactive grants distinguish legacy ambiguity, failures and explicit or silent absence", () => {
  const legacy = "Grant missing or invalid", handover = "handover-without-grant";
  for (const [reason, reports, badge] of [
    ["invalid-evidence", [["train", legacy]], "1 issue"],
    ["invalid-evidence", [["grant", "Invalid JSON"], ["train", legacy]], "2 issues"],
    [handover, [["train", handover]], null],
    [handover, [], null],
    ["no-grant", [], null],
  ]) {
    const f = fixture(), data = fleetData(reason === "no-grant" ? "idle" : "unverified");
    const [wiki] = data.wikis, [p] = wiki.projects;
    wiki.projects = [p];
    p.train.reason = reason;
    data.diagnostics = reports.map(([field, reason]) => ({ vault: wiki.vault, project: p.project, field, reason }));
    f.mod.delivery.hosts.get(null).snapshot = f.context.parseFleet(JSON.stringify(data));
    f.mod.selectView("delivery", f.cx);
    const header = find(f.render(), "delivery-local-wiki-0");
    assert.deepEqual(texts(header).filter(s => / issues?$/.test(s)), badge ? [badge] : []);
    if (badge) for (const [field, message] of reports)
      assert.ok(header.style.tooltip[0].split("\n").some(line => line.startsWith("wiki · ") && line.endsWith(field + " · " + message)));
    else {
      const row = find(f.tree, "delivery-local-wiki-0-project-0");
      assert.ok(holding(row, reason === handover ? "Unverified" : "Idle").style.tooltip[0].endsWith(reason));
      assert.equal(holding(row, "No budget data").style.tooltip[0], "Unavailable");
      for (const n of kit.walk(f.tree)) assert.doesNotMatch(n.style.tooltip?.[0] || "", /Grant missing|Invalid JSON/);
    }
  }
});

test("folded diagnostics retain each source, isolate vaults and prefer failures in either order", () => {
  for (const reverse of [false, true]) {
    const f = fixture(), data = fleetData("unverified"), host = f.mod.delivery.hosts.get(null);
    const [wiki] = data.wikis, [p] = wiki.projects;
    host.prefs.roots = ["/root"];
    Object.assign(p.train, { reason: "handover-without-grant", paused: null });
    p.inbox = { ...wiki.projects[1].inbox };
    data.wikis.push({ vault: "/empty", alias: "empty", projects: [] });
    const failures = [
      ["wiki", "train", "Invalid JSON"], ["wiki", "paused", "Unreadable directory"],
      ["wiki", "budget", "Missing or oversized record"], ["foo", "bus", "Symlinked path"],
      ["wiki", "incoming", "Denied"], ["foo", "incoming", "Denied"],
      [null, "bus", "Redirected or missing directory"], ["foo", "unknown", "Future reason"],
    ];
    data.diagnostics = failures.map(([project, field, reason]) => ({ vault: wiki.vault, project, field, reason, severity: "info" }));
    data.diagnostics.push(
      { vault: wiki.vault, project: "wiki", field: "train", reason: p.train.reason },
      { vault: wiki.vault, project: "foo", field: "bus", reason: "Other bus target" },
      { vault: "/empty", project: null, field: "bus", reason: "Conflicting state" },
      { vault: "/outside", project: null, field: "vault", reason: "Access denied" });
    if (reverse) data.diagnostics.reverse();
    host.snapshot = f.context.parseFleet(JSON.stringify(data));
    f.mod.cockpit.trains = "all";
    const compact = find(f.render(), "cockpit-train-1");
    assert.match(holding(compact, "No wave data").style.tooltip[0], /Validate.*Invalid JSON.*handover-without-grant/);
    assert.match(holding(compact, "Paused —").style.tooltip[0], /ownership.*Unreadable directory$/);
    f.mod.selectView("delivery", f.cx);
    const row = find(f.render(), "delivery-local-wiki-0-project-0");
    assert.match(holding(row, "—").style.tooltip[0], /Validate.*Invalid JSON.*handover-without-grant/);
    assert.match(holding(row, "No budget data").style.tooltip[0], /presence and size.*Missing or oversized record$/);
    assert.equal(f.context.deliveryReason(host.snapshot.diagnostics, wiki.vault, "foo", "held"), "Symlinked path");
    host.folded.add(wiki.vault);
    const header = find(f.render(), "delivery-local-wiki-0"), tip = header.style.tooltip[0];
    assert.ok(texts(header).includes("8 issues"));
    for (const [owner, field, reason] of failures) {
      const suffix = field === "unknown" ? "refresh. · Fleet status" : field + " · " + reason;
      assert.equal(tip.split("\n").filter(line => (!owner || line.startsWith(owner + " · ")) && line.endsWith(suffix)).length, 1);
    }
    assert.doesNotMatch(tip, /Future reason/);
    assert.doesNotMatch(tip, /Conflicting state|Access denied/);
    const empty = find(f.tree, "delivery-local-wiki-1");
    assert.ok(texts(empty).includes("1 issue"));
    assert.match(empty.style.tooltip[0], /Conflicting state/);
    assert.match(holding(f.tree, "outside · Fleet diagnostic").style.tooltip[0], /ownership.*vault · Access denied/);
  }
});

test("optional markers are scoped to their producer fields and explicit warnings still count", () => {
  const { deliveryIssue } = fixture().context;
  for (const [field, reason] of [["bus", "Other bus target"], ["train", "handover-without-grant"]]) {
    const d = { vault: "/vault", project: "wiki", field, reason };
    assert.equal(deliveryIssue(d), false);
    for (const change of [{ field: "grant" }, { project: null }, { severity: "warning" }, { severity: "error" }])
      assert.equal(deliveryIssue({ ...d, ...change }), true);
  }
});

test("only absent or informational severity allows a routine bus diagnostic to hide the badge", () => {
  const f = fixture(), data = fleetData(), host = f.mod.delivery.hosts.get(null);
  const [routing] = data.diagnostics;
  f.mod.selectView("delivery", f.cx);
  for (const [severity, expected] of [
    ["fail", ["1 issue"]], [" Critical ", ["1 issue"]], ["", ["1 issue"]], [false, ["1 issue"]],
    ["info", []], [" INFO ", []], [null, []], [undefined, []],
  ]) {
    data.diagnostics = [{ ...routing, severity }];
    host.snapshot = f.context.parseFleet(JSON.stringify(data));
    const header = find(f.render(), "delivery-local-wiki-0");
    assert.deepEqual(texts(header).filter(s => / issues?$/.test(s)), expected, String(severity));
  }
});

const idleRecords = "Idle · records missing (possibly uninitialized). No action needed while idle. · records_root · ENOENT";

function recordsFleet(count) {
  const data = fleetData(), [wiki] = data.wikis, [base] = wiki.projects;
  wiki.alias = wiki.vault;
  wiki.projects = Array.from({ length: count }, (_, i) => ({
    ...base, project: "p" + i, lanes: { ...base.lanes, now: 0 },
    inbox: { incoming: 0, pending: 0, held: 0, pending_notes: 0 },
  }));
  // delivery-wiki 1.42.4 does not identify default versus custom records paths.
  data.diagnostics = wiki.projects.map(({ project }) =>
    ({ vault: wiki.vault, project, field: "records_root", reason: "ENOENT" }));
  return data;
}

test("empty wiki headers show a safe alias and vault guidance", () => {
  const f = fixture(), data = recordsFleet(0), [wiki] = data.wikis;
  f.mod.selectView("delivery", f.cx);
  f.mod.delivery.hosts.get(null).snapshot = data;
  const tip = () => find(f.render(), "delivery-local-wiki-0").style.tooltip[0];
  assert.equal(tip(), "vault");
  wiki.alias = "/Vault";
  assert.equal(tip(), "Vault");
  wiki.alias = "  ";
  assert.equal(tip(), "Wiki");
  data.diagnostics.push({ vault: wiki.vault, project: null, field: "bindings", reason: "Invalid JSON at offset 9" });
  assert.match(tip(), /^Wiki\n.*Validate.*bindings · Invalid JSON$/);
});

test("nine idle projects share one summary and cause while retaining badges and individual detail", () => {
  const f = fixture(), data = recordsFleet(9), [wiki] = data.wikis;
  wiki.projects[0].inbox = { incoming: 2, pending: null, held: 0, pending_notes: 4 };
  wiki.projects[1].inbox.incoming = null;
  data.diagnostics.reverse();
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = f.context.parseFleet(JSON.stringify(data));
  f.mod.selectView("delivery", f.cx);
  for (const folded of [false, true]) {
    if (folded) host.folded.add(wiki.vault);
    const header = find(f.render(), "delivery-local-wiki-0");
    assert.ok(texts(header).includes("9 issues"));
    assert.ok(texts(header).includes("Intake 6+"));
    assert.equal(header.style.tooltip[0], [
      "vault", "9 projects · incoming 2+, pending —, held 0, pending_notes 4",
      "9 projects (p0, p1, +7 more) · " + idleRecords,
    ].join("\n"));
    if (!folded) {
      const row = find(f.tree, "delivery-local-wiki-0-project-8");
      assert.ok(kit.walk(row).some(n => n.style.tooltip?.[0] ===
        "p8 · incoming 0, pending 0, held 0, pending_notes 0\np8 · " + idleRecords));
    }
  }
});

test("blank severities share a grouped cause without a trailing separator and retain issue counts", () => {
  const f = fixture(), data = recordsFleet(4);
  f.mod.selectView("delivery", f.cx);
  for (const severities of [["", "", "", ""], [" ", " ", " ", " "], ["", " ", "\t", ""]]) {
    data.diagnostics.forEach((d, i) => { d.severity = severities[i]; });
    f.mod.delivery.hosts.get(null).snapshot = f.context.parseFleet(JSON.stringify(data));
    const header = find(f.render(), "delivery-local-wiki-0");
    assert.ok(texts(header).includes("4 issues"));
    assert.match(header.style.tooltip[0].split("\n").at(-1), /^4 projects \(p0, p1, \+2 more\) · Expected evidence.*records_root · ENOENT$/);
  }
});

test("grouping counts distinct known owners per vault, severity and classification", () => {
  const { deliveryIntake } = fixture().context, data = recordsFleet(8), [wiki] = data.wikis;
  const reports = data.diagnostics, tip = () => deliveryIntake(wiki, reports, wiki.projects, reports).tooltip;
  for (const d of reports.slice(3)) d.severity = "warning";
  reports.push({ ...reports[0] }, { ...reports[0], project: "P0" }, { ...reports[0], project: null });
  assert.equal(tip().split(idleRecords).length - 1, 3);
  assert.match(tip(), /5 projects \(p3, p4, \+3 more\) · Expected evidence.*records_root · ENOENT · warning/);
  delete reports[3].severity;
  assert.match(tip(), /4 projects \(p0, p1, \+2 more\) · Idle.*records_root · ENOENT/);
  assert.match(tip(), /\nP0 · Expected evidence.*records_root · ENOENT\nExpected evidence.*records_root · ENOENT\n/);
  wiki.projects[3].lanes.now = 1;
  assert.equal(tip().split(idleRecords).length - 1, 3);
  reports[2].vault = "/other";
  assert.doesNotMatch(tip(), /\np2 ·/);
});

test("idle records require exact v1 evidence and numeric zero Now", () => {
  const { deliveryIntake, deliveryIssue } = fixture().context, data = recordsFleet(1), [wiki] = data.wikis;
  const [base] = data.diagnostics, [p] = wiki.projects;
  const check = (d, expected) => {
    assert.equal(deliveryIssue(d), true);
    const tip = deliveryIntake(wiki, [d], [p], [d]).tooltip;
    assert.equal(tip.includes(idleRecords), expected);
    if (expected) assert.ok(tip.endsWith(idleRecords));
  };
  for (const severity of [undefined, null, "info"]) check({ ...base, severity }, true);
  for (const severity of ["warning", "error", " INFO ", "unknown", false]) check({ ...base, severity }, false);
  for (const patch of [{ project: "P0" }, { project: null }, { field: "grant" }, { reason: "ENOENT " }, { reason: "enoent" }])
    check({ ...base, ...patch }, false);
  for (const now of [1, null, undefined, "0"]) {
    p.lanes.now = now;
    check(base, false);
  }
});

test("vault bindings failure overrides idle records in either diagnostic order", () => {
  const { deliveryReason } = fixture().context, data = recordsFleet(1), [wiki] = data.wikis;
  const [idle] = data.diagnostics, [p] = wiki.projects;
  const failure = { vault: wiki.vault, project: null, field: "bindings", reason: "Invalid JSON" };
  for (const diagnostics of [[idle, failure], [failure, idle]])
    assert.equal(deliveryReason(diagnostics, wiki.vault, p.project, "pending_notes", undefined, p), failure.reason);
});

test("stronger records failures precede idle evidence in either order", () => {
  const f = fixture(), data = recordsFleet(1), [wiki] = data.wikis, [p] = wiki.projects;
  const [idle] = data.diagnostics;
  const reasons = ["Unsafe record permissions", "Redirected directory", "Grant project mismatch", "EACCES", "Invalid JSON"];
  f.mod.selectView("delivery", f.cx);
  for (const reason of reasons) for (const reverse of [false, true]) {
    p.inbox.pending_notes = reverse ? null : 0;
    const failure = { ...idle, reason: reason + " at /full/path" };
    data.diagnostics = reverse ? [failure, idle] : [idle, failure];
    f.mod.delivery.hosts.get(null).snapshot = f.context.parseFleet(JSON.stringify(data));
    const header = find(f.render(), "delivery-local-wiki-0"), row = find(f.tree, "delivery-local-wiki-0-project-0");
    assert.ok(texts(header).includes("2 issues"));
    const advice = holding(row, "No budget data").style.tooltip[0];
    assert.ok(advice.endsWith("records_root · " + reason));
    assert.doesNotMatch(advice, /full\/path/);
    const detail = kit.walk(row).find(n => n.style.tooltip?.[0].includes("pending_notes")).style.tooltip[0];
    for (const tip of [header.style.tooltip[0], detail])
      assert.ok(tip.endsWith("p0 · " + advice + "\np0 · " + idleRecords));
  }
});

test("fleet guidance pairs recognized causes with manual actions and secondary codes", () => {
  const { deliveryAdvice } = fixture().context;
  for (const [reason, action] of [
    ...["Wave claim binding differs", "Wave settlement has no matching claim", "Wave claim slots are not contiguous",
      "Wave claim or settlement slot is outside the grant", "Duplicate wave claim", "Unsettled earlier wave"]
      .map(reason => [reason, /check.*claims.*settlements.*grant/i]),
    ...["Invalid extension history", "Missing extension ledger", "Extension ledger rollback or invalid count",
      "Missing extension receipt", "Extension receipt mismatch", "Extension grant mismatch",
      "Invalid extension timestamp", "Invalid feedback credit", "Daily extension cap exceeded or changed",
      "Extension outside grant time bounds", "Extension exceeds absolute expiry or safe bounds", "Extension in the future"]
      .map(reason => [reason, /compare.*extension ledger.*receipts.*grant/i]),
    ...["Invalid run or dispatch entry", "Invalid ledger event sequence", "Future event", "Duplicate ledger event"]
      .map(reason => [reason, /check.*budget ledger.*timestamps.*duplicates/i]),
    ...["Invalid entry", "Invalid staged name", "Missing note"]
      .map(reason => [reason, /check.*intake.*names.*note/i]),
    ...["Expected a confined regular file", "Record identity changed before reading",
      "Record identity changed while reading", "Duplicate JSON field"]
      .map(reason => [reason, /verify.*regular file.*unique JSON.*retry/i]),
    ["Missing or invalid Wave-Train grant", /regenerate.*grant\.json/],
    ["WIKI_SYMLINK", /direct path.*root/], ["WIKI_INVALID_PATH", /direct path.*root/],
    ["Project path mismatch", /project_path.*_meta\/local\.md/],
    ["Unbound vault state", /verify.*VAULT_STATE/i], ["Missing intake directory", /restore.*intake directory/i],
    ["Unsupported vault", /scripts\/wiki\.mjs/], ["Expected a directory", /select.*directory/i],
    ["Grant not yet issued", /clock.*issue time/], ["Extension writer busy", /wait.*refresh/i],
    ["Invalid settlement", /settlement.*claim/], ["Missing or invalid wave recap evidence", /recap\.json.*claim/],
    ["Invalid portfolio ledger schema or identity", /ledger.*schema.*project/],
    ["Invalid budget limits", /check.*budget limits/i],
    ["Budget usage exceeds the supported range", /check recorded usage amounts in the budget ledger/i],
    ...["Evidence changed", "Record changed", "Records root changed", "Train evidence changed"]
      .map(reason => [reason, /refresh.*retry/i]),
    ["decision-records-root-required: pin grant.decisionRecordsRoot", /Set decisionRecordsRoot.*grant\.json/],
    ["Unsafe record permissions", /0700.*0600.*owner-only/],
    ...["Unreadable evidence", "Unreadable directory", "EACCES"].map(r => [r, /ownership.*read access/]),
    ...["Redirected directory", "Symlinked path", "Unsafe evidence path"].map(r => [r, /direct path.*root/]),
    ["Redirected or missing directory", /real directory/], ["ENOENT", /restore or initialize/],
    ["Unavailable bindings", /verify.*_meta\/local\.md/], ["Invalid grant", /regenerate.*grant\.json/],
    ["Grant project mismatch", /another project.*regenerate/], ["Invalid JSON", /Validate/],
    ["invalid-json", /Validate/], ["Missing or oversized record", /presence and size/],
    ["Unknown bus target", /registered wiki projects/], ["Conflicting runner lock", /active runner.*runner\.lock/],
    ["Wave state without grant", /reconcile.*wave state/], ["unknown-owner", /runner\.lock/],
  ]) {
    const advice = deliveryAdvice({ field: "train", reason });
    assert.match(advice, action, reason);
    assert.ok(advice.endsWith("train · " + reason), advice);
  }
  assert.match(deliveryAdvice({ field: "train", reason: "Invalid grant at records/grant.json" }), /Invalid grant · records\/grant\.json$/);
  for (const suffix of [" at records/grant.json: secret", ": ../grant.json", " at grant.json\nprivate"])
    assert.ok(deliveryAdvice({ field: "train", reason: "Invalid grant" + suffix }).endsWith("train · Invalid grant"));
  for (const reason of ["__proto__", "constructor", "secret string"])
    assert.match(deliveryAdvice({ field: "train", reason }), /^Fleet status.*Inspect.*refresh\. · train$/);
});

test("board and compact trains share safe guidance without leaking raw diagnostic context", () => {
  const f = fixture(), data = fleetData("unverified"), [wiki] = data.wikis, [p] = wiki.projects;
  wiki.projects = [p];
  wiki.alias = wiki.vault = "/private/records/team";
  const d = { vault: wiki.vault, project: p.project, field: "train", reason: "Unsafe record permissions", path: "records/grant.json" };
  p.train.reason = d.reason;
  data.diagnostics = [d, { ...d, vault: "/private/outside", project: "token=private", hint: "_meta/local.md" }];
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = f.context.parseFleet(JSON.stringify(data));
  f.mod.cockpit.trains = "all";
  const check = node => {
    const tip = node.style.tooltip[0];
    assert.match(tip, /0700.*0600.*Unsafe record permissions.*records\/grant\.json/);
    assert.equal(tip.split(d.reason).length, 2);
  };
  const compact = find(f.render(), "cockpit-train-0");
  check(compact);
  check(holding(compact, "Unverified"));
  f.mod.selectView("delivery", f.cx);
  const header = () => find(f.render(), "delivery-local-wiki-0");
  check(header());
  assert.ok(texts(header()).includes("1 issue"));
  check(holding(f.tree, "Unverified"));
  assert.ok(kit.walk(f.tree).some(n => n.style.tooltip?.[0].includes("_meta/local.md")));
  for (const bad of ["/private/grant.json", "C:\\private\\grant.json", "\\\\private\\grant.json",
    "../private", "records/../grant.json", "https://private", "grant.json\nprivate", "Bearer private",
    "ghp_private", { private: true }, ["private"], "private".repeat(100)]) {
    const [report] = host.snapshot.diagnostics;
    Object.assign(report, { path: bad, hint: bad, field: "train", reason: d.reason + " at /private/file" });
    host.snapshot.wikis[0].projects[0].train.reason = "private secret";
    host.snapshot.diagnostics[1] = { ...report, vault: "/private/outside", project: "../private", field: "private token" };
    assert.match(header().style.tooltip[0], /0700.*0600/);
    for (const n of kit.walk(f.tree))
      assert.doesNotMatch([n.style.tooltip?.[0], ...n.items.filter(i => typeof i === "string")].join(" "), /private|secret|ghp_|Bearer/);
  }
  host.snapshot.diagnostics = [];
  const train = host.snapshot.wikis[0].projects[0].train;
  for (const reason of ["private secret", "runner.lock", null]) {
    train.reason = reason;
    assert.match(holding(f.render(), "Unverified").style.tooltip[0], /grant\.json.*runner\.lock.*refresh/);
  }
  train.reason = "Grant project mismatch: records/grant.json";
  assert.match(holding(f.render(), "Unverified").style.tooltip[0], /another project.*records\/grant\.json/);
});

test("grouped advice preserves distinct safe hints with their owners", () => {
  const { deliveryIntake } = fixture().context, { wikis: [wiki], diagnostics } = recordsFleet(4);
  diagnostics[2].hint = "grant.json";
  diagnostics[3].path = "runner.lock";
  const tip = deliveryIntake(wiki, diagnostics, wiki.projects, diagnostics).tooltip;
  assert.match(tip, /4 projects .*p2 · grant\.json.*p3 · runner\.lock/);
});

test("Unverified shows the producer grant failure before the train reason", () => {
  const f = fixture(), data = fleetData("unverified"), [wiki] = data.wikis, [p] = wiki.projects;
  p.train.reason = "invalid-evidence";
  data.diagnostics = [{ vault: wiki.vault, project: p.project, field: "grant", reason: "Missing or invalid Wave-Train grant" }];
  f.mod.delivery.hosts.get(null).snapshot = data;
  f.mod.selectView("delivery", f.cx);
  assert.match(holding(f.render(), "Unverified").style.tooltip[0],
    /regenerate.*grant\.json.*grant · Missing or invalid Wave-Train grant · invalid-evidence$/);
});

test("matched display names survive headers, titles, accessibility labels and pills", () => {
  for (const name of ["token-service", "auth-token-service", "password-manager", "sk-learn-tools", "München東京", "project-" + "a".repeat(75)]) {
    const f = fixture(), data = fleetData(), [wiki] = data.wikis, [p] = wiki.projects;
    wiki.alias = "/private/My Delivery Wiki";
    p.project = name;
    data.diagnostics = [{ vault: wiki.vault, project: name, field: "grant", reason: "Invalid grant" }];
    f.mod.delivery.hosts.get(null).snapshot = data;
    f.add("S");
    Object.assign(f.terms[0], { machine: null, cwd: "/vault/projects/" + name, labels: { role: "supervisor" } });
    assert.ok(holding(find(f.render(), "card-S"), name), name);
    f.mod.selectView("delivery", f.cx);
    const header = find(f.render(), "delivery-local-wiki-0"), row = find(f.tree, "delivery-local-wiki-0-project-0");
    assert.ok(texts(header).includes("My Delivery Wiki"));
    assert.equal(header.style.accessibility_label[0], "My Delivery Wiki");
    assert.ok(header.style.tooltip[0].includes("\n" + name + " · "));
    assert.ok(holding(row, name));
    assert.equal(row.style.accessibility_label[0], name);
  }
});

test("unmatched roots identify only safe basenames in labels and tooltips", () => {
  const f = fixture(), data = fleetData();
  const safe = ["team-a", "team-b", "My Delivery Wiki", "token-service-delivery-wiki", "sk-learn-tools-delivery-wiki", "東京 München"];
  const unsafe = ["ghp_sensitive", "token=private", "sk-proj-0123456789abcdef", "sk-0123456789abcdef", "Bearer sensitive"];
  data.diagnostics = [...safe, ...unsafe].map(name => name === "team-b" ? "C:\\private\\team-b" : "/private/" + name)
    .map(vault => ({ vault, project: null, field: "root", reason: "Expected a directory" }));
  f.mod.delivery.hosts.get(null).snapshot = data;
  f.mod.selectView("delivery", f.cx);
  f.render();
  assert.equal(texts(f.tree).filter(text => text === "Fleet diagnostic").length, unsafe.length);
  for (const label of [...safe.map(name => name + " · Fleet diagnostic"), "Fleet diagnostic"]) {
    const tip = holding(f.tree, label).style.tooltip[0];
    assert.ok(tip.startsWith(label + " · "));
    assert.match(tip, /Select an existing directory.*root · Expected a directory$/);
    assert.doesNotMatch(tip, /private|sensitive/);
  }
});

test("vault directory failures identify the wiki structure to restore", () => {
  const { deliveryAdvice } = fixture().context;
  const reason = "Expected a directory";
  assert.match(deliveryAdvice({ field: "vault", reason }), /Restore.*projects\/.*scripts\/.*supported wiki.*vault · Expected a directory$/);
  assert.match(deliveryAdvice({ field: "root", reason }), /Select an existing directory.*root · Expected a directory$/);
});

test("matched vault headers show invalid directory names and filter unknown diagnostic owners", () => {
  const f = fixture(), data = fleetData(), [{ vault }] = data.wikis;
  data.diagnostics = [
    { vault, field: "project", reason: "invalid-name", project: "Foo Bar" },
    ...["token=private", "../private", "ghp_sensitive", "Foo Bar"].map(project => ({ vault, field: "train", reason: "Invalid grant", project })),
  ];
  f.mod.delivery.hosts.get(null).snapshot = data;
  f.mod.selectView("delivery", f.cx);
  const tip = find(f.render(), "delivery-local-wiki-0").style.tooltip[0];
  assert.match(tip, /Foo Bar · .*project · invalid-name/);
  assert.equal(tip.split("Foo Bar").length, 2);
  assert.doesNotMatch(tip, /private|sensitive/);
});
