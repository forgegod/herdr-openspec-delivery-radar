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
  assert.deepEqual(header.style.h, [40]);
  assert.match(header.style.tooltip[0], /Missing lane/);
  assert.ok(kit.walk(header).some(n => n.kind.endsWith("triangle-alert.svg")));
  assert.equal(texts(find(f.tree, row))[0], "F");
  assert.equal(texts(find(f.tree, row))[1], "foo");
  const briefs = find(f.tree, row + "-briefs");
  assert.deepEqual(texts(briefs), [
    "Briefs", "1 in flight · 2 queued",
    "Now", "1", "Next", "2", "Later", "—", "Parked", "0",
    "Intake 4+", "Incoming —", "Pending —", "Held —", "Notes 4",
  ]);
  assert.ok(texts(find(f.tree, row)).some(s => s.includes("Other bus target")));
  assert.ok(texts(find(f.tree, wiki + "-project-0")).some(s => s.includes("Missing lane")));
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
  assert.equal(tip("Paused").startsWith("Paused"), true);
  assert.equal(tip("Wave 0"), "Wave 0");
  assert.equal(tip("0 of 10 left"), "0 of 10 · Less than 20% of waves remain");
  const pausedSpend = "Budget paused · daily runs paused 5 / 4 125%";
  assert.ok(texts(row()).includes(pausedSpend));
  for (const part of [pausedSpend, "Day $0.00", "Week $8.25 / $10.00", "weekly usd warning $8.25 / $10.00 82.5%"])
    assert.ok(tip(pausedSpend).includes(part), part);
  p.budget.signals.pop();
  assert.ok(!texts(row()).some(s => s.includes("runs")));
  assert.ok(texts(row()).includes("Budget paused · weekly usd warning $8.25 / $10.00 82.5%"));
  p.train = { ...fleetData("unverified").wikis[0].projects[0].train, paused: null };
  p.budget = null;
  data.diagnostics = ["bus", "bindings", "records_root", "budget", "runner.lock", "train", "grant", "paused"]
    .map(field => ({ vault: "/vault", project: ["bus", "bindings"].includes(field) ? null : "wiki", field, reason: field }));
  assert.ok(!texts(row()).includes("No budget data"));
  assert.equal(find(row(), "delivery-local-wiki-0-project-0-waves"), null);
  assert.equal(texts(row()).filter(s => s === "—").length, 1);
  const source = s => s.split(" · ").at(-1);
  assert.equal(source(tip("—")), "bindings");
  const [bindings] = data.diagnostics.splice(1, 1);
  assert.equal(tip("—"), "Unavailable");
  data.diagnostics.splice(1, 0, bindings);
  assert.equal(source(tip("Unverified")), "grant");
  assert.equal(source(tip("Paused —")), "paused");
  assert.ok(texts(row()).some(s => s.endsWith("budget")));
  data.diagnostics.pop();
  assert.equal(source(tip("Paused —")), "grant");
  p.train.reason = "grant";
  assert.equal(source(tip("Unverified")), "grant");
  p.train = null;
  const titleUnknownTip = () => kit.walk(row()).filter(n => n.items.includes("—"))[0].style.tooltip[0];
  for (const expected of ["grant", "train", "runner.lock"]) {
    assert.equal(source(titleUnknownTip()), expected);
    data.diagnostics.pop();
  }
  data.diagnostics.pop();
  for (const expected of ["records_root", "bindings", "Unavailable"]) {
    if (expected === "Unavailable") assert.match(titleUnknownTip(), /grant\.json.*runner\.lock/);
    else assert.equal(source(titleUnknownTip()), expected);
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
  assert.ok(texts(f.render()).includes("0m20s left"));
  tick(20000, true);
  assert.ok(texts(f.render()).includes("0m00s left"));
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
  const monograms = () => Array.from({ length: 4 }, (_, i) => texts(find(f.tree, "cockpit-train-" + i))[0]);
  const names = () => Array.from({ length: 4 }, (_, i) => texts(find(f.tree, "cockpit-train-" + i))[1]);
  for (const [mode, extra] of [["active", 2], ["all", 3]]) {
    f.mod.cockpit.trains = mode;
    f.render();
    assert.deepEqual(monograms(), ["V", "Z", "E", "A"]);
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
    const expected = sort === "name" ? first : urgent;
    assert.equal(texts(items[start + 1])[0], expected[0]);
    assert.equal(texts(items[start + 1])[1], expected);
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
  assert.deepEqual(texts(card()), [
    "W", "wiki", "Running", "Paused —",
    "Lane directory missing. Verify the project briefs directory. · later · Missing lane",
    "Now 1", "Next 2", "Later —", "Intake 3",
    "Wave 3", "1 of 10 left", "4m05s left", "daily runs paused 5 / 4 125%",
  ]);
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

test("wave gauge clamps on slim 3px bar while B1 single-line spend omits USD bars and keeps deadline and cap explanations", () => {
  const f = fixture({ theme: () => ({ working: "#00ff00", blocked: "#ffff00", ansi1: "#ff0000", dim: "#777777" }) });
  const data = f.mod.delivery.hosts.get(null).snapshot = trainFleet(), p = data.wikis[0].projects[0];
  f.mod.selectView("delivery", f.cx);
  const id = "delivery-local-wiki-0-project-0";
  const gauge = key => find(f.render(), id + "-" + key)?.style;
  for (const [left, max, width, color] of [[0, 10, "0%", "#ffff00"], [1, 10, "10%", "#ffff00"],
    [2, 10, "20%", "#00ff00"], [12, 10, "100%", "#00ff00"], [null, 10, "0%", "#00ff00"], [3, null, "0%", "#00ff00"]]) {
    Object.assign(p.train, { waves_remaining: left, max_waves: max });
    const bar = gauge("waves");
    assert.deepEqual([bar.h[0], bar.w[0], bar.bg[0], bar.transition[0]], [3, width, color, "width"]);
  }
  assert.equal(gauge("weekly"), undefined);
  assert.equal(gauge("daily"), undefined);
  assert.equal(holding(f.tree, "Budget paused · daily runs paused 5 / 4 125%").style.text_color[0], "#ff0000");
  assert.equal(holding(f.tree, "0m00s left").style.tooltip[0], new Date(0).toISOString());
  p.budget.paused = false;
  p.budget.signals = [];
  f.render();
  const healthySpend = holding(f.tree, "Spend · Day $0.00 · Week $8.25 / $10.00");
  assert.equal(healthySpend.style.text_color[0], "#777777");
  assert.match(healthySpend.style.tooltip[0], /run cap/);
  p.train.deadline_ms = null;
  f.render();
  assert.equal(holding(f.tree, "No wall limit").style.tooltip[0], "The train reported no wall-time limit.");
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
    assert.ok(texts(f.render()).some(s => s.startsWith("Timed out · ")));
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
      assert.ok(!texts(row).includes("No budget data"));
      if (reason === handover) assert.ok(texts(row).some(s => s.includes("Interactive handover without a grant")));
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
    assert.ok(!texts(compact).includes("No wave data"));
    assert.match(holding(compact, "Unverified").style.tooltip[0], /Validate.*Invalid JSON.*handover-without-grant/);
    assert.ok(texts(compact).some(s => reverse
      ? /ownership.*incoming · Denied/.test(s)
      : /Validate.*Invalid JSON.*handover-without-grant/.test(s)));
    assert.match(holding(compact, "Paused —").style.tooltip[0], /ownership.*Unreadable directory$/);
    f.mod.selectView("delivery", f.cx);
    const row = find(f.render(), "delivery-local-wiki-0-project-0");
    assert.ok(texts(row).some(s => /Validate.*Invalid JSON.*handover-without-grant/.test(s)));
    assert.ok(texts(row).some(s => /presence and size.*Missing or oversized record$/.test(s)));
    assert.ok(!texts(row).includes("No budget data"));
    assert.equal(f.context.deliveryReason(host.snapshot.diagnostics, wiki.vault, "foo", "held"), "Symlinked path");
    host.folded.add(wiki.vault);
    const header = find(f.render(), "delivery-local-wiki-0"), tip = header.style.tooltip[0];
    assert.ok(texts(header).includes("8 issues"));
    assert.equal(find(f.tree, "delivery-local-wiki-0-project-0"), null);
    for (const [owner, field, reason] of failures) {
      const suffix = field === "unknown" ? "refresh. · Fleet status" : field + " · " + reason;
      assert.equal(tip.split("\n").filter(line => (!owner || line.startsWith(owner + " · ")) && line.endsWith(suffix)).length, 1);
    }
    assert.doesNotMatch(tip, /Future reason/);
    assert.doesNotMatch(tip, /Conflicting state|Access denied/);
    const empty = find(f.tree, "delivery-local-wiki-1");
    assert.ok(texts(empty).includes("1 issue"));
    assert.match(empty.style.tooltip[0], /Conflicting state/);
    assert.ok(texts(f.tree).includes("outside · Fleet diagnostic"));
    assert.ok(texts(f.tree).some(s => /ownership.*vault · Access denied/.test(s)));
    assert.ok(kit.walk(f.tree).some(n => /outside · Fleet diagnostic · .*ownership.*vault · Access denied/.test(n.style.tooltip?.[0] || "")));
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

test("nine idle projects share one grouped inline summary while suppressing amber issue badges and keeping tooltip parity", () => {
  const f = fixture(), data = recordsFleet(9), [wiki] = data.wikis;
  wiki.projects[0].inbox = { incoming: 2, pending: null, held: 0, pending_notes: 4 };
  wiki.projects[1].inbox.incoming = null;
  data.diagnostics.reverse();
  const host = f.mod.delivery.hosts.get(null);
  host.snapshot = f.context.parseFleet(JSON.stringify(data));
  f.mod.selectView("delivery", f.cx);
  const groupedLine = "9 projects (p0, p1, +7 more) · " + idleRecords;
  for (const folded of [false, true]) {
    if (folded) host.folded.add(wiki.vault);
    const header = find(f.render(), "delivery-local-wiki-0");
    assert.deepEqual(texts(header).filter(s => / issues?$/.test(s)), []);
    assert.ok(texts(header).includes("Intake 6+"));
    assert.equal(header.style.tooltip[0], [
      "vault", "9 projects · incoming 2+, pending —, held 0, pending_notes 4",
      groupedLine,
    ].join("\n"));
    if (!folded) {
      assert.ok(texts(f.tree).includes(groupedLine));
      const row = find(f.tree, "delivery-local-wiki-0-project-8");
      assert.ok(!texts(row).some(s => s.includes(idleRecords)));
      assert.ok(kit.walk(row).some(n => n.style.tooltip?.[0] ===
        "p8 · incoming 0, pending 0, held 0, pending_notes 0\np8 · " + idleRecords));
    } else {
      assert.ok(!texts(f.tree).includes(groupedLine));
      assert.equal(find(f.tree, "delivery-local-wiki-0-project-8"), null);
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

test("stronger records failures precede idle evidence in either order and count only actionable issues", () => {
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
    assert.deepEqual(texts(header).filter(s => / issues?$/.test(s)), ["1 issue"]);
    const rowStrings = texts(row);
    const adviceIdx = rowStrings.findIndex(s => s.endsWith("records_root · " + reason));
    const idleIdx = rowStrings.indexOf(idleRecords);
    assert.ok(adviceIdx >= 0, reason);
    assert.ok(idleIdx > adviceIdx, reason);
    const advice = rowStrings[adviceIdx];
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
    assert.ok(texts(f.tree).includes(label));
    const callout = kit.walk(f.tree).find(n => n.style.tooltip?.[0]?.startsWith(label + " · "));
    assert.ok(callout, label);
    assert.match(callout.style.tooltip[0], /Select an existing directory.*root · Expected a directory$/);
  }
  assert.ok(texts(f.tree).some(s => /Select an existing directory.*root · Expected a directory$/.test(s)));
  for (const n of kit.walk(f.tree))
    assert.doesNotMatch([n.style.tooltip?.[0], ...n.items.filter(i => typeof i === "string")].join(" "), /private|sensitive/);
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

test("cleanError and machineStatus map host failures fail-closed without leaking printable secrets or paths", () => {
  let overlay;
  const f = fixture({ openOverlay: spec => { overlay = spec; } });
  const { cleanError, openSettings } = f.context;
  const missing = vm.runInContext("missingCli", f.context);
  assert.equal(cleanError(null), "");
  assert.equal(cleanError(undefined), "");
  assert.equal(cleanError(""), "");
  assert.equal(cleanError(missing), missing);
  assert.match(cleanError("\x1b[31m\x00   \x1b[0m"), /^Delivery status check failed · /);
  assert.match(cleanError("Timed out at /private/secret"), /^Timed out · /);
  assert.match(cleanError("ETIMEDOUT connecting to private.host"), /^Timed out · /);
  assert.match(cleanError("Invalid fleet-status response: /private/vault"), /^Invalid fleet-status output · /);
  assert.match(cleanError("SyntaxError: Unexpected token < in JSON at /Users/alice/secret"), /^Invalid fleet-status output · /);
  assert.match(cleanError("EACCES: permission denied, open '/private/ghp_secret123456'"), /^Permission denied running delivery-wiki · /);
  assert.match(cleanError("Cannot find module '/private/token=secret'"), /^CLI dependency or path missing · /);
  assert.match(cleanError("ssh: connect to host private.internal: Connection refused"), /^Host connection failed · /);
  assert.equal(cleanError("fleet-status failed (42) at /private/file"),
    "delivery-wiki exited with status 42 · Check the CLI configuration and refresh.");
  assert.match(cleanError("fleet-status failed (999)"), /^Delivery status check failed · /);

  const local = f.mod.delivery.hosts.get(null);
  local.prefs.roots = ["/r"];
  for (const hostile of [
    "Bearer secret_token_value /private/key.pem",
    "ghp_0123456789abcdef0123456789abcdef at C:\\Users\\alice\\secret.json",
    "sk-proj-0123456789abcdef \\\\private-server\\share\\token=secret",
    "\x1b[31mFatal: /private/records/grant.json password=topsecret\x1b[0m\nsecond line",
    "EACCES: /private/path Bearer topsecret",
  ]) {
    const cleaned = cleanError(hostile);
    assert.ok(cleaned.length > 0);
    assert.doesNotMatch(cleaned, /private|secret|alice|Bearer|ghp_|sk-proj|password|Users|key\.pem/i);
    local.error = hostile;
    openSettings(f.mod, null, f.cx);
    const status = overlay.props.cockpitSettings.hosts.find(h => h.host === null).status;
    assert.equal(status, cleaned);
    assert.doesNotMatch(status, /private|secret|alice|Bearer|ghp_|sk-proj|password|Users|key\.pem/i);
  }
});

test("owner-aware actionableIssue, deliveryAlerts, wikiInlineNotes, projectInlineNotes and supervisorTarget ambiguity", () => {
  const f = fixture();
  const {
    idleRecordsMissing, actionableIssue, deliveryIssue, deliveryIntake,
    deliveryAlerts, wikiInlineNotes, projectInlineNotes, compactTrainIssue, supervisorTarget,
  } = f.context;

  const data9 = recordsFleet(9), [wiki9] = data9.wikis;
  for (let i = 0; i < 9; i++) {
    assert.equal(idleRecordsMissing(data9.diagnostics[i], wiki9.projects[i]), true);
    assert.equal(deliveryIssue(data9.diagnostics[i]), true);
    assert.equal(actionableIssue(data9.diagnostics[i], wiki9.projects[i]), false);
  }
  assert.match(deliveryIntake(wiki9, data9.diagnostics, wiki9.projects, data9.diagnostics).tooltip,
    /9 projects \(p0, p1, \+7 more\) · Idle · records missing/);

  const notes9 = wikiInlineNotes(wiki9, data9.diagnostics);
  assert.deepEqual(kit.plain(notes9.alerts), []);
  assert.equal(notes9.idleSummary.length, 1);
  assert.match(notes9.idleSummary[0], /^9 projects \(p0, p1, \+7 more\) · Idle · records missing/);
  assert.equal(notes9.groupedIdle.size, 9);
  assert.deepEqual(kit.plain(projectInlineNotes(wiki9, wiki9.projects[0], data9.diagnostics, true)),
    { alerts: [], notes: [], crashed: false });

  const data3 = recordsFleet(3), [wiki3] = data3.wikis;
  const notes3 = wikiInlineNotes(wiki3, data3.diagnostics);
  assert.deepEqual(kit.plain(notes3.idleSummary), []);
  assert.equal(notes3.groupedIdle.size, 0);
  const p3Notes = projectInlineNotes(wiki3, wiki3.projects[0], data3.diagnostics, false);
  assert.deepEqual(kit.plain(p3Notes.alerts), []);
  assert.equal(p3Notes.notes.length, 1);
  assert.match(p3Notes.notes[0], /^Idle · records missing/);

  const before = JSON.stringify(data3.diagnostics);
  const mixed = [
    data3.diagnostics[0],
    { vault: wiki3.vault, project: "p0", field: "records_root", reason: "Unsafe record permissions" },
    { vault: wiki3.vault, project: "p0", field: "records_root", reason: "Unsafe record permissions" },
  ];
  const p0Mixed = projectInlineNotes(wiki3, wiki3.projects[0], mixed, false);
  assert.equal(p0Mixed.alerts.length, 1);
  assert.match(p0Mixed.alerts[0], /0700.*0600.*Unsafe record permissions/);
  assert.equal(p0Mixed.notes.length, 1);
  assert.match(p0Mixed.notes[0], /^Idle · records missing/);
  assert.equal(JSON.stringify(data3.diagnostics), before);
  assert.deepEqual(kit.plain(compactTrainIssue(wiki3, wiki3.projects[0], mixed)),
    { text: p0Mixed.alerts[0], crashed: false });

  const crashedP = { ...wiki3.projects[0], train: { ...wiki3.projects[0].train, state: "crashed", reason: "open-claim" } };
  assert.deepEqual(kit.plain(compactTrainIssue(wiki3, crashedP, [])), { text: "open-claim", crashed: true });
  const crashedWithDiag = projectInlineNotes(wiki3, crashedP, [
    { vault: wiki3.vault, project: "p0", field: "records_root", reason: "Unsafe record permissions" },
  ]);
  assert.equal(crashedWithDiag.alerts.length, 2);
  assert.match(crashedWithDiag.alerts[0], /0700.*0600.*Unsafe record permissions/);
  assert.equal(crashedWithDiag.alerts[1], "open-claim");

  for (const unverifiedReason of [null, "no-grant"]) {
    const unverifiedIdleP = {
      ...wiki3.projects[0],
      lanes: { ...wiki3.projects[0].lanes, now: 0 },
      train: { ...wiki3.projects[0].train, state: "unverified", reason: unverifiedReason },
    };
    const idleDiag = [{ vault: wiki3.vault, project: "p0", field: "records_root", reason: "ENOENT" }];
    const unverifiedIdle = projectInlineNotes(wiki3, unverifiedIdleP, idleDiag, false);
    assert.equal(unverifiedIdle.alerts.length, 1);
    assert.match(unverifiedIdle.alerts[0], /^Train status is unverified\./);
    assert.doesNotMatch(unverifiedIdle.alerts[0], /^Idle · records missing/);
    assert.equal(unverifiedIdle.notes.length, 1);
    assert.match(unverifiedIdle.notes[0], /^Idle · records missing/);
    const unverifiedGrouped = projectInlineNotes(wiki3, unverifiedIdleP, idleDiag, true);
    assert.equal(unverifiedGrouped.alerts.length, 1);
    assert.deepEqual(kit.plain(unverifiedGrouped.notes), []);
  }

  const handoverP = { ...wiki3.projects[0], train: { ...wiki3.projects[0].train, state: "unverified", reason: "handover-without-grant" } };
  const handoverNotes = projectInlineNotes(wiki3, handoverP, []);
  assert.deepEqual(kit.plain(handoverNotes.alerts), []);
  assert.equal(handoverNotes.notes.length, 1);
  assert.match(handoverNotes.notes[0], /Interactive handover without a grant/);
  assert.equal(compactTrainIssue(wiki3, handoverP, []), null);

  const local = f.mod.delivery.hosts.get(null), remote = f.mod.delivery.hosts.get("KVM");
  local.prefs.roots = ["/r"];
  local.snapshot = data9;
  assert.deepEqual(kit.plain(deliveryAlerts(f.mod.delivery.hosts.values())), { issues: 0, hostError: false });
  remote.prefs.roots = ["/r"];
  remote.error = "Timed out";
  remote.snapshot = fleetData();
  assert.deepEqual(kit.plain(deliveryAlerts(f.mod.delivery.hosts.values())), { issues: 2, hostError: true });

  const tiers = new Map([["p0", ["a1", "a2"]]]);
  assert.equal(supervisorTarget(tiers, "p0", null).ambiguous, true);
  assert.equal(supervisorTarget(new Map([["p0", ["a1"]]]), "p0", null).ambiguous, false);
});

test("Delivery cards enforce Brief-First hierarchy, crashed border, inline Supervisor hints and zero hostile host-error leaks", () => {
  const theme = {
    foreground: "#f3f4f6", muted: "#9196a1", dim: "#6b707b", border: "#272a31",
    input: "#333741", raised: "#1d1f25", selected: "#272a32", hover: "#1e2026",
    blocked: "#f59e0b", working: "#eab308", ansi1: "#f87171", accent: "#60a5fa",
  };
  let execCalls = 0;
  const spaces = [{ id: "s1", name: "atlas", tabs: [], machine: null }];
  const f = fixture({ theme: () => theme, spaces: () => spaces, exec: () => { execCalls++; } });
  const local = f.mod.delivery.hosts.get(null);
  local.prefs.roots = ["/r"];
  local.snapshot = {
    schema_version: 1, observed_at_ms: 42, received_at_ms: f.now,
    wikis: [
      {
        vault: "/v1", alias: "/v1/team-wiki",
        projects: [
          {
            project: "atlas",
            lanes: { now: 2, next: 3, later: 5, parked: 0 },
            inbox: { incoming: 1, pending: 2, held: 0, pending_notes: 0 },
            train: { state: "crashed", reason: "open-claim", paused: false, wave: 4, max_waves: 10, waves_remaining: 1, deadline_ms: f.now + 60000 },
            budget: { paused: false, daily_usd: { used: 1.4, cap: null }, weekly_usd: { used: 4.25, cap: 25 }, signals: [] },
          },
          {
            project: "studio",
            lanes: { now: 0, next: 0, later: 0, parked: 0 },
            inbox: { incoming: 0, pending: 0, held: 0, pending_notes: 0 },
            train: { state: "idle", reason: "no-grant", paused: false, wave: null, max_waves: null, waves_remaining: null, deadline_ms: null },
            budget: null,
          },
        ],
      },
      { vault: "/v2", alias: "/v2/second-wiki", projects: [] },
    ],
    diagnostics: [
      { vault: "/v1", project: null, field: "bindings", reason: "Unavailable bindings" },
      { vault: "/v1", project: "studio", field: "records_root", reason: "ENOENT" },
    ],
  };

  f.mod.selectView("delivery", f.cx);
  f.render();

  // Flat board gap(6), zero pt/pb, trailing h(8), mt(4) on second wiki only
  assert.equal(f.context.deliveryCell, undefined);
  const board = find(f.tree, "delivery-board");
  assert.deepEqual(board.style.gap, [6]);
  assert.equal(board.style.pt, undefined);
  assert.equal(board.style.pb, undefined);
  assert.deepEqual(board.items.at(-1).style.h, [8]);
  assert.equal(find(board, "delivery-local-wiki-0").style.mt, undefined);
  assert.deepEqual(find(board, "delivery-local-wiki-1").style.mt, [4]);

  // Crashed card chrome: px(7) py(7) border(1) alpha(ansi1, "66"), hover bg without hover border_color
  const atlasCard = find(board, "delivery-local-wiki-0-project-0");
  assert.deepEqual([atlasCard.style.px[0], atlasCard.style.py[0], atlasCard.style.border[0]], [7, 7, 1]);
  assert.equal(atlasCard.style.border_color[0], "#f8717166");
  assert.equal(atlasCard.style.bg[0], "#f3f4f60a");
  assert.equal(atlasCard.hoverStyle.bg[0], "#f3f4f612");
  assert.equal(atlasCard.hoverStyle.border_color, undefined);

  // Brief-First order on atlasCard: monogram + title -> crashed alert -> Briefs + pipeline -> Wave -> Spend -> Focus Supervisor
  const atlasStrings = texts(atlasCard);
  const idxTitle = atlasStrings.indexOf("atlas");
  const idxAlert = atlasStrings.indexOf("open-claim");
  const idxBriefs = atlasStrings.indexOf("Briefs");
  const idxWave = atlasStrings.indexOf("Wave 4");
  const idxSpend = atlasStrings.indexOf("Spend · Day $1.40 · Week $4.25 / $25.00");
  const idxSup = atlasStrings.indexOf("Focus Supervisor");
  assert.ok(idxTitle > 0 && idxAlert > idxTitle && idxBriefs > idxAlert && idxWave > idxBriefs && idxSpend > idxWave && idxSup > idxSpend);
  const healthySpendEl = holding(atlasCard, "Spend · Day $1.40 · Week $4.25 / $25.00");
  assert.deepEqual(healthySpendEl.style.min_w, [0]);
  assert.deepEqual(healthySpendEl.style.truncate, []);

  // quietBudget warning/paused branch also truncates on one line, and null waves_remaining with max_waves=10 renders "10 max" (not "10 max left")
  const atlasRef = local.snapshot.wikis[0].projects[0];
  const savedTrain = { ...atlasRef.train }, savedBudget = atlasRef.budget;
  atlasRef.train = { ...savedTrain, waves_remaining: null, max_waves: 10 };
  atlasRef.budget = {
    ...savedBudget,
    signals: [{ window: "weekly", metric: "usd", level: "warning", used: 21.5, cap: 25, percentage: 86 }],
  };
  f.render();
  const maxOnlyAtlas = find(f.tree, "delivery-local-wiki-0-project-0");
  assert.ok(texts(maxOnlyAtlas).includes("10 max"));
  assert.ok(!texts(maxOnlyAtlas).includes("10 max left"));
  const warnSpendText = "Spend warning · weekly usd warning $21.50 / $25.00 86%";
  const warnSpendEl = holding(maxOnlyAtlas, warnSpendText);
  assert.deepEqual(warnSpendEl.style.min_w, [0]);
  assert.deepEqual(warnSpendEl.style.truncate, []);
  atlasRef.train = savedTrain;
  atlasRef.budget = savedBudget;
  f.render();

  // Proportional pipeline segments (2, 3, 5; parked=0 omitted)
  const pipeline = find(atlasCard, "delivery-local-wiki-0-project-0-pipeline");
  assert.deepEqual(pipeline.items.map(seg => seg.style.flex_grow[0]), [2, 3, 5]);

  // Studio card: all-zero lanes omits pipeline bar, collapses intake to "Intake 0", omits Wave & Spend, shows unlinked Focus Supervisor inline reason in t.dim
  const studioCard = find(board, "delivery-local-wiki-0-project-1");
  assert.equal(studioCard.style.border_color[0], theme.border);
  assert.equal(studioCard.handlers.on_click, undefined);
  assert.equal(find(studioCard, "delivery-local-wiki-0-project-1-pipeline"), null);
  assert.ok(texts(studioCard).includes("Intake 0"));
  assert.equal(find(studioCard, "delivery-local-wiki-0-project-1-waves"), null);
  const unlinkedReason = "No live Supervisor or unique matching space on this host";
  assert.equal(holding(studioCard, unlinkedReason).style.text_color[0], theme.dim);

  // Ambiguous live Supervisors render inline warning in t.blocked
  for (const id of ["S1", "S2"]) {
    f.add(id);
    Object.assign(f.terms.at(-1), { machine: null, cwd: "/v1/projects/atlas", labels: { role: "supervisor" } });
  }
  f.render();
  const ambiguousReason = "Multiple live Supervisors match this project";
  const reloadedAtlas = find(f.tree, "delivery-local-wiki-0-project-0");
  assert.equal(holding(reloadedAtlas, ambiguousReason).style.text_color[0], theme.blocked);

  // Zero items_start() anywhere and zero background exec probes
  for (const n of kit.walk(f.tree)) assert.equal(n.style.items_start, undefined);
  assert.equal(execCalls, 0);

  // Hostile printable secrets and paths in state.error never leak to board callouts or tooltips
  for (const hostile of [
    "Bearer super_secret_token /private/home/alice/id_rsa",
    "C:\\Users\\alice\\ghp_0123456789abcdef0123456789abcdef",
    "sk-proj-0123456789abcdef at \\\\private-host\\vault\\password=secret",
  ]) {
    local.error = hostile;
    f.render();
    for (const n of kit.walk(f.tree)) {
      const combined = [n.style.tooltip?.[0], ...n.items.filter(i => typeof i === "string")].join(" ");
      assert.doesNotMatch(combined, /super_secret_token|private|alice|id_rsa|ghp_|sk-proj|password|Users/i);
    }
    assert.ok(texts(f.tree).includes(f.context.cleanError(hostile)));
  }
});
