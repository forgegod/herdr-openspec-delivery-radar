import { run } from "herdr";
import { intakeFields, laneFields } from "./delivery-client.js";
import { focusAgent } from "./zoom.js";
import { prepareSpace } from "./space-arrival.js";

export function wikiName(wiki) {
  return deliveryLabel(wiki.alias.split(/[\\/]/).filter(Boolean).pop(), "Wiki");
}

export function deliveryIssue(d) {
  if (d.project === null) return true;
  if (d.severity != null && (typeof d.severity !== "string" || d.severity.trim().toLowerCase() !== "info")) return true;
  // Legacy missing/invalid and missing/oversized reports cannot establish absence.
  if (d.field === "bus" && d.reason === "Other bus target") return false;
  return !(d.field === "train" && d.reason === "handover-without-grant");
}

export function idleRecordsMissing(d, p) {
  return p?.lanes?.now === 0 && d.field === "records_root" && d.reason === "ENOENT"
    && (d.severity == null || d.severity === "info");
}

export function actionableIssue(d, owner) {
  return deliveryIssue(d) && !idleRecordsMissing(d, owner);
}

function deliveryEvidence(diagnostics, vault, project, field, p) {
  const sources = {
    train: ["grant", "train", "runner.lock", "records_root"],
    paused: ["paused", "grant", "records_root"], budget: ["budget", "records_root"],
    pending_notes: ["pending_notes", "records_root"],
    incoming: ["incoming", "bus"], pending: ["pending", "held", "bus"], held: ["held", "pending", "bus"],
  }[field] || [field];
  const candidates = sources.map(key => [project, key]);
  if (sources.includes("bus")) candidates.push([null, "bus"]);
  candidates.push([null, "bindings"]);
  let idle, info;
  for (const [owner, key] of candidates) {
    for (const d of diagnostics) {
      if (d.vault !== vault || d.project !== owner || d.field !== key) continue;
      if (idleRecordsMissing(d, p)) idle ??= d;
      else if (deliveryIssue(d)) return d;
      else info ??= d;
    }
  }
  return idle ?? info;
}

export function deliveryReason(diagnostics, vault, project, field, fallback = "Unavailable", p) {
  return deliveryEvidence(diagnostics, vault, project, field, p)?.reason || fallback;
}

// Only curated codes and record identifiers cross the diagnostic display boundary.
const readAdvice = "Evidence is unreadable. Check ownership, owner read access and directory traversal.";
const pathAdvice = "Evidence failed path checks. Use a direct path inside the configured root without redirects.";
const grantAdvice = "Inspect or regenerate Wave-Train grant.json for this project.";
const lockAdvice = "Runner ownership is unclear. Compare the active runner with runner.lock and resolve conflicting ownership before retrying.";
const jsonAdvice = "The record contains invalid JSON. Validate its syntax or regenerate the record.";
const trainAdvice = "Train status is unverified. Check grant.json and runner.lock and refresh.";
const fleetAdvice = new Map([
  ["Unsafe record permissions", "Private records or handovers allow too much access. Restrict directories to 0700 and files to 0600 for owner-only access."],
  ...["Unreadable evidence", "Unreadable directory", "EACCES", "Denied", "Access denied"].map(code => [code, readAdvice]),
  ...["Redirected directory", "Symlinked path", "Unsafe evidence path", "Linked entry", "Invalid state path",
    "WIKI_SYMLINK", "WIKI_INVALID_PATH"].map(code => [code, pathAdvice]),
  ["Redirected or missing directory", "Directory missing or redirected. Verify a real directory exists under the expected root."],
  ["ENOENT", "Expected evidence is missing. Check the location and restore or initialize the record if needed."],
  ["No records", "Records are unavailable. Verify the records directory."],
  ["Unavailable records root", "Records are unavailable. Verify the project records directory and checkout binding."],
  ["Unavailable bindings", "Checkout binding unavailable. Add or verify the checkout binding in _meta/local.md."],
  ["Duplicate project binding", "Multiple checkout bindings found. Keep one binding for this project in _meta/local.md."],
  ["Invalid grant", "The grant is invalid. " + grantAdvice],
  ...["Grant missing or invalid", "Missing or invalid Wave-Train grant"]
    .map(code => [code, "The grant is missing or invalid. " + grantAdvice]),
  ["Grant not yet issued", "The grant starts in the future. Check the system clock and wait until the issue time."],
  ["decision-records-root-required: pin grant.decisionRecordsRoot",
    "The decision records location is missing. Set decisionRecordsRoot in grant.json to the approved absolute directory."],
  ["Extension writer busy", "A grant extension is in progress. Wait for the writer to finish and refresh."],
  ...["Wave claim binding differs", "Wave settlement has no matching claim", "Wave claim slots are not contiguous",
    "Wave claim or settlement slot is outside the grant", "Duplicate wave claim", "Unsettled earlier wave"]
    .map(code => [code, "Wave history is inconsistent. Check claims and settlements in order against the grant’s wave limits."]),
  ...["Invalid extension history", "Missing extension ledger", "Extension ledger rollback or invalid count",
    "Missing extension receipt", "Extension receipt mismatch", "Extension grant mismatch",
    "Invalid extension timestamp", "Invalid feedback credit", "Daily extension cap exceeded or changed",
    "Extension outside grant time bounds", "Extension exceeds absolute expiry or safe bounds", "Extension in the future"]
    .map(code => [code, "Extension history is incomplete or inconsistent. Compare the extension ledger and receipts with the current grant."]),
  ...["Invalid run or dispatch entry", "Invalid ledger event sequence", "Future event", "Duplicate ledger event"]
    .map(code => [code, "Budget events failed validation. Check budget ledger entries for incorrect timestamps, ordering and duplicates."]),
  ...["Invalid entry", "Invalid staged name", "Missing note"]
    .map(code => [code, "Intake entry is incomplete or invalid. Check intake file names and restore any missing note."]),
  ...["Expected a confined regular file", "Record identity changed before reading",
    "Record identity changed while reading", "Duplicate JSON field"]
    .map(code => [code, "Record read failed. Verify a stable regular file inside the records root with unique JSON keys, then retry."]),
  ["Invalid settlement", "Wave settlement failed verification. Compare the settlement with the matching claim and grant."],
  ["Missing or invalid wave recap evidence", "Wave recap unavailable or invalid. Check recap.json against the wave claim and settlement."],
  ["Invalid portfolio ledger schema or identity", "Budget ledger verification failed. Check the ledger schema and project identity."],
  ["Invalid budget limits", "Budget configuration is invalid. Check the budget limits against the supported ranges."],
  ["Budget usage exceeds the supported range", "Budget usage is out of range. Check recorded usage amounts in the budget ledger."],
  ...["Evidence changed", "Record changed", "Records root changed", "Train evidence changed"]
    .map(code => [code, "Evidence changed during the check. Refresh after writes finish and retry if needed."]),
  ["Unknown grant", "Grant status is unknown. " + grantAdvice],
  ["Grant project mismatch", "The grant targets another project. " + grantAdvice],
  ["Grant project mismatch or unknown controls", "Check the grant target and supported controls. " + grantAdvice],
  ["Invalid JSON", jsonAdvice], ["invalid-json", jsonAdvice],
  ["Missing or oversized record", "Check record presence and size. Regenerate the record if necessary."],
  ["Project path mismatch", "Checkout binding points to the wrong project. Correct project_path in _meta/local.md."],
  ["Unbound vault state", "The state directory is unbound. Verify VAULT_STATE and its binding to this wiki."],
  ["Missing intake directory", "Intake is unavailable. Restore the intake directory for the configured bus target."],
  ["Unsupported vault", "This folder is not a supported wiki. Select a vault containing scripts/wiki.mjs."],
  ["Expected a directory", "The configured location is not a folder. Select an existing directory."],
  ["Unknown bus target", "Routing destination unknown. Check the bus target against registered wiki projects."],
  ["Other bus target", "The bus routes to another project. Verify the destination if unexpected."],
  ["Conflicting runner lock", lockAdvice], ["Unverified lock owner", lockAdvice], ["unknown-owner", lockAdvice],
  ["Wave state without grant", "No matching grant. Verify grant.json and reconcile stale wave state with the operator."],
  ["Runner evidence without grant", "Runner has no matching grant. Check runner.lock and verify grant.json."],
  ["Conflicting vault state", "Vault state records disagree. Check the vault binding and refresh."],
  ["Conflicting state", "State records disagree. Check the current vault binding and refresh."],
  ["Missing lane", "Lane directory missing. Verify the project briefs directory."],
  ["invalid-name", "Project name is invalid. Check the project directory name against the wiki naming rules."],
  ["invalid-evidence", "Evidence could not be verified. Inspect the affected record and refresh."],
  ["handover-without-grant", "Interactive handover without a grant. No action needed for interactive delivery."],
]);
const trainCodes = new Set(["runner.lock", "no-grant", "open-claim", "expired", "exhausted", "unspent-grant"]);
const evidenceFields = new Set([...intakeFields, ...laneFields, "bus", "bindings", "vault", "root", "project",
  "train", "records_root", "grant", "runner.lock", "budget", "paused"]);

// Matched identities come from the wiki registry. Free-form diagnostic owners
// and unmatched root names need stricter checks before they can be displayed.
export function deliveryLabel(value, fallback = "Project") {
  return typeof value === "string" && value.trim() && value.length <= 255
    && !/[\\/\p{Cc}\u2028\u2029]/u.test(value) ? value : fallback;
}

function diagnosticLabel(value, fallback = "Project") {
  return typeof value === "string" && /^[a-z\d][a-z\d._-]{0,63}$/i.test(value)
    && !/(?:^|[-_.])(?:token|secret|password|bearer|gh[pousr]|github_pat|sk|xox[baprs])[-_.]|[a-z\d]{24}/i.test(value)
    ? value : fallback;
}

function diagnosticBasename(value) {
  const name = value.split(/[\\/]/).filter(Boolean).pop();
  if (!name || name.length > 255 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(name)) return "";
  const credential = /(?:^|[ ._-])(?:gh[pousr]_|github_pat_|xox[baprs]-|bearer +|sk-(?:proj-|svcacct-|[a-z\d_]{16,}))/i;
  return credential.test(name) || /[a-z\d]{24}/i.test(name) ? "" : name;
}

export function unmatchedLabel(d) {
  const identity = d.project == null ? diagnosticBasename(d.vault) : diagnosticLabel(d.project);
  return [identity, "Fleet diagnostic"].filter(Boolean).join(" · ");
}

function recordHint(value) {
  return typeof value === "string" && /^(?:_meta\/local\.md|(?:records\/)?(?:wave-train\/)?(?:grant\.json|runner\.lock(?:\/owner\.json)?|handover\.json|state\.json|recap\.json|wave-train-extensions\.json))$/.test(value);
}

function evidenceContext(d) {
  // Match a known prefix independently, but accept detail only as a whole identifier.
  const parts = fleetAdvice.has(d.reason) ? [d.reason] : d.reason.split(/ at |: /);
  const code = fleetAdvice.has(parts[0]) ? parts[0] : null;
  const inline = code && parts.length === 2 ? parts[1] : null;
  const hints = new Set([d.path, d.hint, d.detail, inline].filter(recordHint));
  return { code, hints };
}

function evidenceText(d, code, missing) {
  const field = evidenceFields.has(d.field) ? d.field : "Fleet status";
  let action = fleetAdvice.get(code) || "Fleet status could not verify this check. Inspect local project evidence and refresh.";
  if (missing) action = "Idle · records missing (possibly uninitialized). No action needed while idle.";
  if (code === "Expected a directory" && field === "vault")
    action = "The wiki directory structure is incomplete. Restore the projects/ and scripts/ directories or select a supported wiki.";
  if (code === "invalid-evidence" && field === "train") action = trainAdvice;
  if (code === "handover-without-grant" && deliveryIssue(d))
    action = "Handover flagged without a grant. Verify the delivery mode and check grant.json if a train was expected.";
  return [action, field, code].filter(Boolean).join(" · ");
}

export function deliveryAdvice(d, owner, extra) {
  const { code, hints } = evidenceContext(d);
  const parts = [evidenceText(d, code, idleRecordsMissing(d, owner)), ...hints];
  if (extra !== code && (trainCodes.has(extra) || fleetAdvice.has(extra))) parts.push(extra);
  return parts.join(" · ");
}

export function trainContext(reason, unverified = false) {
  if (trainCodes.has(reason)) return unverified ? trainAdvice + " · " + reason : reason;
  if (typeof reason === "string" && evidenceContext({ reason }).code)
    return deliveryAdvice({ field: "train", reason });
  if (unverified) return trainAdvice;
}

export function deliveryExplanation(diagnostics, vault, p, field) {
  const d = deliveryEvidence(diagnostics, vault, p.project, field, p);
  if (field !== "train") return d ? deliveryAdvice(d, p) : "Unavailable";
  const reason = p.train?.reason;
  if (d) return deliveryAdvice(d, p, reason);
  return trainContext(reason, !p.train || p.train.state === "unverified") || "Unavailable";
}

function intakeLabel(sum, incomplete) {
  return incomplete ? (sum ? sum + "+" : "—") : String(sum);
}

function evidenceLines(evidence, owners) {
  const groups = new Map(), failures = [], idle = [];
  for (const d of evidence) {
    const owner = owners.get(d.project);
    if (!owner) {
      const label = d.field === "project" && d.reason === "invalid-name" ? deliveryLabel : diagnosticLabel;
      failures.push([d.project && label(d.project), deliveryAdvice(d)].filter(Boolean).join(" · "));
      continue;
    }
    const missing = idleRecordsMissing(d, owner);
    const severity = typeof d.severity === "string" ? d.severity.trim() : "";
    const key = JSON.stringify([d.field, d.reason, severity, missing]);
    const { code, hints } = evidenceContext(d);
    if (!groups.has(key)) groups.set(key, { cause: evidenceText(d, code, missing), severity, missing, names: new Map() });
    const { names } = groups.get(key);
    if (!names.has(d.project)) names.set(d.project, new Set());
    for (const hint of hints) names.get(d.project).add(hint);
  }
  for (const { cause, severity, missing, names } of groups.values()) {
    const lines = missing ? idle : failures;
    if (names.size <= 3) {
      for (const [name, hints] of names) lines.push([deliveryLabel(name), cause, ...hints].join(" · "));
    } else {
      const sample = [...owners.keys()].filter(name => names.has(name)).slice(0, 2).map(name => deliveryLabel(name));
      const label = names.size + " projects (" + sample.join(", ") + ", +" + (names.size - 2) + " more)";
      const parts = [label, cause];
      if (/^(info|warning|error|critical|fail)$/i.test(severity)) parts.push(severity);
      for (const [name, hints] of names) if (hints.size) parts.push(deliveryLabel(name), ...hints);
      lines.push(parts.join(" · "));
    }
  }
  return failures.concat(idle);
}

export function deliveryIntake(wiki, diagnostics, projects = wiki.projects, issues = []) {
  let total = 0, unknown = false;
  const owners = new Map(projects.map(p => [p.project, p]));
  const evidence = new Set(issues.filter(d => d.vault === wiki.vault));
  // Keep failures alongside idle context even when every intake count is known.
  const idleOwners = new Set();
  for (const d of diagnostics) {
    if (d.vault === wiki.vault && idleRecordsMissing(d, owners.get(d.project))) idleOwners.add(d.project);
  }
  if (idleOwners.size) {
    for (const d of diagnostics) {
      if (d.vault === wiki.vault && idleOwners.has(d.project) && deliveryIssue(d)) evidence.add(d);
    }
  }
  const parts = intakeFields.map(field => {
    let sum = 0, incomplete = false;
    for (const p of projects) {
      const value = p.inbox[field];
      if (value === null) {
        incomplete = true;
        const source = deliveryEvidence(diagnostics, wiki.vault, p.project, field, p);
        if (source) evidence.add(source);
      } else sum += value;
    }
    total += sum;
    unknown ||= incomplete;
    return field + " " + intakeLabel(sum, incomplete);
  });
  const details = [];
  if (projects.length) {
    const title = projects.length === 1 ? deliveryLabel(projects[0].project) : projects.length + " projects";
    details.push(title + " · " + parts.join(", "));
  }
  return { label: intakeLabel(total, unknown), tooltip: details.concat(evidenceLines(evidence, owners)).join("\n") };
}

// Compare components on the same host only. A matching prefix must end at a separator.
function deliveryPath(path, project) {
  let normalized = (path ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (project !== undefined) normalized += "/projects/" + project;
  return /^(?:[A-Za-z]:\/|\/\/)/.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function deliveryMatch(terminal, space, host, wikis) {
  if (!terminal || terminal.machine !== host || !wikis?.length || (terminal.state && terminal.state !== "live")) return null;
  const label = terminal.labels?.role;
  const explicit = label === "supervisor" || label === "driver";
  const name = (terminal.name ?? "").toLowerCase();
  const tokens = name.split(/[^\p{L}\p{N}]+/u).filter(s => s === "supervisor" || s === "driver");
  if (/^sup-./.test(name)) tokens.unshift("supervisor");
  const inferred = tokens.length === 1 && (tokens[0] === "driver" || /^(supervisor|sup)-./.test(name));
  const role = explicit ? label : inferred ? tokens[0] : null;
  if (!role) return null;
  const cwd = deliveryPath(terminal.cwd), tab = space?.tabs?.find(t => t.id === terminal.tab);
  const names = [space?.name, tab?.name, tab?.title, terminal.title, terminal.name];
  const candidates = wikis.flatMap(wiki => wiki.projects.map(({ project }) => ({ wiki, project, role })));
  for (const test of [
    ({ wiki, project }) => (cwd + "/").startsWith(deliveryPath(wiki.vault, project) + "/"),
    ({ project }) => terminal.labels?.project === project,
    ({ project }) => names.includes(project),
  ]) {
    const hits = candidates.filter(test);
    if (hits.length) return hits.length === 1 ? hits[0] : null;
  }
  if (!explicit || !terminal.cwd) return null;
  const roots = wikis.filter(w => deliveryPath(w.vault) === cwd);
  if (roots.length !== 1) return null;
  const wiki = roots[0];
  if (wiki.projects.length === 1) return { wiki, project: wiki.projects[0].project, role, root: true };
  return role === "supervisor" && wiki.projects.length > 1 ? { wiki, project: null, role } : null;
}

// Resolve once per frame. A shared root with multiple live Supervisors is ambiguous for both cards and clicks.
export function deliveryLinks(hosts, model) {
  const links = new Map();
  // Keep the full set for the button even when ambiguous shared cards are removed below.
  model.deliverySupervisors = new Map();
  if (![...hosts.values()].some(state => state.snapshot?.wikis.length)) return links;
  const spacesById = new Map(model.sp.map(s => [s.id, s]));
  const agentsByAddress = new Map(model.every.map(a => [a.address, a]));
  const sharedRoots = new Map();
  for (const terminal of model.all) {
    if (terminal.state !== "live") continue;
    const agent = agentsByAddress.get(terminal.address);
    const space = spacesById.get(terminal.space ?? agent?.space);
    const machine = terminal.machine !== undefined ? terminal.machine
      : space?.machine !== undefined ? space.machine
      : terminal.address.includes("/") ? terminal.address.split("/")[0] : null;
    const wikis = hosts.get(machine)?.snapshot?.wikis;
    if (!wikis) continue;
    const match = deliveryMatch({ ...terminal, machine, tab: terminal.tab ?? agent?.tab }, space, machine, wikis);
    if (!match) continue;
    if (match.role === "supervisor") {
      const tiers = model.deliverySupervisors.get(match.wiki) ?? new Map();
      const key = match.root ? null : match.project;
      const addresses = tiers.get(key) ?? [];
      addresses.push(terminal.address);
      tiers.set(key, addresses);
      model.deliverySupervisors.set(match.wiki, tiers);
    }
    if (!match.project) sharedRoots.set(match.wiki, (sharedRoots.get(match.wiki) ?? 0) + 1);
    links.set(terminal.address, { ...match, machine, space, terminal });
  }
  for (const [address, link] of links) if (!link.project && sharedRoots.get(link.wiki) > 1) links.delete(address);
  return links;
}

export function deliveryPill(link) {
  if (!link) return null;
  const label = link.project == null ? wikiName(link.wiki) : deliveryLabel(link.project);
  return { label, tone: "accent", accessibilityLabel: link.role + " · " + label };
}

export function deliveryFocus(model, state, wiki, project) {
  const matches = [...model.deliveryLinks.values()].filter(m => m.wiki === wiki && (!m.project || m.project === project));
  for (const key of [project, null]) {
    const live = matches.filter(m => m.role === "supervisor" && m.project === key);
    if (live.length) return live.length === 1 ? () => focusAgent(live[0].terminal.address) : null;
  }
  const unique = state.snapshot.wikis.filter(w => w.projects.some(p => p.project === project)).length === 1;
  const path = deliveryPath(wiki.vault, project);
  const spaces = model.sp.filter(s => (s.machine ?? null) === state.host && (
    matches.some(m => m.space === s) || (unique && s.name === project) || (deliveryPath(s.folder) + "/").startsWith(path + "/")));
  if (spaces.length !== 1) return null;
  return () => { const { id } = spaces[0]; prepareSpace(id); run("space.select", { id }); };
}

export function deliveryAlerts(hosts) {
  let issues = 0, hostError = false;
  for (const state of hosts ?? []) {
    if (!state?.prefs?.roots?.length) continue;
    if (state.error) {
      hostError = true;
      issues++;
    }
    const snapshot = state.snapshot;
    if (!snapshot) continue;
    const vaults = new Map(snapshot.wikis.map(w => [w.vault, new Map(w.projects.map(p => [p.project, p]))]));
    for (const d of snapshot.diagnostics) {
      if (actionableIssue(d, vaults.get(d.vault)?.get(d.project))) issues++;
    }
  }
  return { issues, hostError };
}

export function wikiInlineNotes(wiki, diagnostics = []) {
  const owners = new Map(wiki.projects.map(p => [p.project, p]));
  const unowned = [], idleBuckets = new Map();
  for (const d of diagnostics) {
    if (d.vault !== wiki.vault) continue;
    const owner = owners.get(d.project);
    if (!owner) {
      if (deliveryIssue(d)) unowned.push(d);
      continue;
    }
    if (!idleRecordsMissing(d, owner)) continue;
    const severity = typeof d.severity === "string" ? d.severity.trim() : "";
    const key = JSON.stringify([d.field, d.reason, severity]);
    if (!idleBuckets.has(key)) idleBuckets.set(key, { owners: new Set(), items: [] });
    const bucket = idleBuckets.get(key);
    bucket.owners.add(d.project);
    bucket.items.push(d);
  }
  const alerts = [...new Set(evidenceLines(unowned, owners))];
  const groupedItems = [], groupedIdle = new Set();
  for (const bucket of idleBuckets.values()) {
    if (bucket.owners.size <= 3) continue;
    for (const name of bucket.owners) groupedIdle.add(name);
    groupedItems.push(...bucket.items);
  }
  const idleSummary = groupedItems.length ? [...new Set(evidenceLines(groupedItems, owners))] : [];
  return { alerts, idleSummary, groupedIdle };
}

export function projectInlineNotes(wiki, p, diagnostics = [], skipGroupedIdle = false) {
  const state = p.train?.state, reason = p.train?.reason;
  const crashed = state === "crashed";
  const alertSet = new Set(), noteSet = new Set();
  const selectedTrain = state === "unverified"
    ? deliveryEvidence(diagnostics, wiki.vault, p.project, "train", p)
    : null;
  let hasOwnTrainAlert = false;
  for (const d of diagnostics) {
    if (d.vault !== wiki.vault || d.project !== p.project) continue;
    if (actionableIssue(d, p)) {
      const extra = d === selectedTrain ? reason : undefined;
      alertSet.add(deliveryAdvice(d, p, extra));
      if (d === selectedTrain || ["grant", "train", "runner.lock", "records_root"].includes(d.field))
        hasOwnTrainAlert = true;
    } else if (idleRecordsMissing(d, p)) {
      if (!skipGroupedIdle) noteSet.add(deliveryAdvice(d, p));
    } else if (!deliveryIssue(d)) {
      noteSet.add(deliveryAdvice(d, p));
    }
  }
  if (state === "unverified" && !hasOwnTrainAlert) {
    if (reason === "handover-without-grant" && (!selectedTrain || !actionableIssue(selectedTrain, p))) {
      noteSet.add(deliveryAdvice({ field: "train", reason }));
    } else if (selectedTrain && idleRecordsMissing(selectedTrain, p)) {
      const ctx = trainContext(reason, true);
      if (ctx) alertSet.add(ctx);
    } else {
      alertSet.add(deliveryExplanation(diagnostics, wiki.vault, p, "train"));
    }
  } else if (state === "crashed" || state === "held") {
    const ctx = trainContext(reason, false);
    if (ctx) alertSet.add(ctx);
  } else if (state === "ended") {
    const ctx = trainContext(reason, false);
    if (ctx) noteSet.add(ctx);
  }
  for (const a of alertSet) noteSet.delete(a);
  return { alerts: [...alertSet], notes: [...noteSet], crashed };
}

export function compactTrainIssue(wiki, p, diagnostics = []) {
  const { alerts, crashed } = projectInlineNotes(wiki, p, diagnostics, true);
  return alerts.length ? { text: alerts[0], crashed } : null;
}

export function supervisorTarget(tiers, project, fallback) {
  const targets = tiers?.get(project) ?? tiers?.get(null) ?? [];
  const ambiguous = targets.length > 1;
  const action = ambiguous ? null : targets.length ? () => focusAgent(targets[0]) : fallback;
  const tip = ambiguous ? "Multiple live Supervisors match this project"
    : targets.length ? "Focus the live Supervisor"
    : fallback ? "No live Supervisor · Select the matching space"
    : "No live Supervisor or unique matching space on this host";
  return { action, tip, ambiguous };
}

export function deliveryWaveWarning(train) {
  return train?.waves_remaining != null && train.max_waves > 0 && train.waves_remaining / train.max_waves < 0.2;
}

export function deliveryRank({ train, budget }) {
  const state = train?.state;
  if (state === "crashed") return 0;
  if (state === "held") return 1;
  if (budget?.paused || (state === "running" && train.paused)) return 2;
  if (state === "running") {
    const warning = budget?.signals?.some(s => s.level === "warning" || s.level === "paused");
    return deliveryWaveWarning(train) || warning ? 3 : 4;
  }
  return { ready: 5, ended: 6, idle: 7 }[state] ?? 8;
}

export function deliveryOrder(a, b, sort = "attention") {
  return (sort === "name" ? 0 : deliveryRank(a) - deliveryRank(b)) || a.project.localeCompare(b.project);
}
