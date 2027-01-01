import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { alpha } from "./color.js";
import { projectMark } from "./project.js";
import { statusMark } from "./status-mark.js";
import { MOTION } from "./motion.js";
import { intakeFields, laneFields } from "./delivery-client.js";
import { deliveryLabel, deliveryWaveWarning, trainContext } from "./delivery-model.js";

export function hasWaveTelemetry(train) {
  return Boolean(train && (
    ["running", "held", "crashed", "ready", "ended"].includes(train.state)
    || train.wave != null || train.waves_remaining != null
    || train.max_waves != null || train.deadline_ms != null
  ));
}

export function deliveryCountdown(deadline, now) {
  if (deadline == null) return { text: "—", next: Infinity };
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const pad = n => String(n).padStart(2, "0");
  if (seconds >= 3600) {
    const minutes = Math.ceil(seconds / 60);
    return { text: Math.floor(minutes / 60) + "h" + pad(minutes % 60) + "m",
      next: deadline - (minutes === 60 ? 3599000 : (minutes - 1) * 60000) };
  }
  return { text: Math.floor(seconds / 60) + "m" + pad(seconds % 60) + "s",
    next: seconds ? deadline - (seconds - 1) * 1000 : Infinity };
}

function trainText(text, color, tip = text) {
  return div().min_w(0).truncate().text_color(color).tooltip(tip).child(text);
}

function trainTitle({ project, train }, reason, t, ps) {
  const state = train?.state;
  const label = state ? state[0].toUpperCase() + state.slice(1) : "—";
  const tip = !train || state === "unverified" ? reason("train") : trainContext(train.reason) || label;
  const color = { running: t.working, held: t.blocked, crashed: t.ansi1 }[state] ?? t.muted;
  const title = deliveryLabel(project);
  return h_flex().h(20).flex_none().items_center().gap(4)
    .child(projectMark("mods/delivery-radar", { name: title }, 14, t, ps))
    .child(trainText(title, t.foreground).flex_1().text_size(14).font_medium())
    .when(state === "running", el => el.child(statusMark("mods/delivery-radar", t, "working")))
    .child(trainText(label, color, tip).flex_none())
    .when(train?.paused !== false, el => el.child(train?.paused
      ? trainText("Paused", t.blocked).font_medium()
      : trainText("Paused —", t.muted, reason("paused"))));
}

const usd = amount => "$" + amount.toFixed(2);
const budgetWindows = [["daily", "Day"], ["weekly", "Week"]];

function signalText({ window, metric, level, used, cap, percentage }) {
  const format = metric === "usd" ? usd : String;
  return [window, metric, level, format(used), "/", format(cap), Number(percentage.toFixed(2)) + "%"].join(" ");
}

function budgetTone(signal, t) {
  return signal?.level === "paused" ? t.ansi1 : signal ? t.blocked : t.working;
}

function leadingSignal(signals = []) {
  let best;
  for (const signal of signals) {
    if (!best || (signal.level === best.level ? signal.percentage > best.percentage : signal.level === "paused"))
      best = signal;
  }
  return best;
}

function compactBudget(budget, t) {
  const alert = leadingSignal(budget.signals);
  if (budget.paused && alert && alert.level !== "paused")
    return trainText("Budget paused · " + signalText(alert), t.ansi1);
  if (alert) return trainText(signalText(alert), budgetTone(alert, t));
  const windows = budgetWindows.map(([key, label]) => ({ label, ...budget[key + "_usd"] }));
  const capped = windows.filter(w => w.cap != null).sort((a, b) => b.used / b.cap - a.used / a.cap)[0];
  const amounts = capped ? capped.label + " " + usd(capped.used) + " / " + usd(capped.cap)
    : windows.filter(w => w.used != null).map(w => w.label + " " + usd(w.used)).join(" · ");
  return budget.paused ? trainText(["Budget paused", amounts].filter(Boolean).join(" · "), t.ansi1)
    : trainText(amounts, t.dim ?? t.muted);
}

function quietBudget(budget, t) {
  if (!budget) return null;
  const windows = [], allSignals = (budget.signals ?? []).map(signalText);
  let uncapped = false;
  for (const [key, label] of budgetWindows) {
    const win = budget[key + "_usd"];
    if (win?.used == null) continue;
    if (win.cap == null) uncapped = true;
    windows.push(label + " " + usd(win.used) + (win.cap == null ? "" : " / " + usd(win.cap)));
  }
  const alert = leadingSignal(budget.signals);
  if (!budget.paused && !alert) {
    const text = ["Spend", ...windows].join(" · ");
    const tip = uncapped ? text + " · A run cap can still apply." : text;
    return div().text_size(11).line_height("15px").text_color(t.dim ?? t.muted).tooltip(tip).child(text);
  }
  const paused = budget.paused || alert?.level === "paused";
  const color = paused ? t.ansi1 : t.blocked;
  const text = budget.paused
    ? ["Budget paused", alert ? signalText(alert) : windows.join(" · ")].filter(Boolean).join(" · ")
    : "Spend warning · " + signalText(alert);
  const tip = [text, ...windows, ...allSignals].filter((v, i, a) => v && a.indexOf(v) === i).join("\n");
  return div().text_size(11).line_height("15px").text_color(color).tooltip(tip).child(text);
}

export function compactTrain(row, project, reason, now, t, { issue = null, intake = { label: "0", tooltip: "" }, ps } = {}) {
  const { train, budget } = project;
  row.child(trainTitle(project, reason, t, ps));
  if (issue) {
    const tone = issue.crashed ? (t.ansi1 ?? t.blocked) : t.blocked;
    row.child(h_flex().h(16).flex_none().items_center().gap(4)
      .child(svg("mods/delivery-radar/icons/triangle-alert.svg").size(11).flex_none().text_color(tone))
      .child(trainText(issue.text, tone).text_size(11)));
  }
  const chip = (label, val, key, activeBg, activeFg) => {
    const missing = val == null, positive = !missing && val > 0;
    const bg = missing ? alpha(t.blocked, "18") : positive ? activeBg : alpha(t.foreground, "07");
    const fg = missing ? t.blocked : positive ? activeFg : (t.dim ?? t.muted);
    const text = label + " " + (missing ? "—" : val);
    return h_flex().h(16).px(5).rounded(4).flex_none().items_center().bg(bg)
      .child(trainText(text, fg, missing ? reason(key) : text).text_size(11).font_medium());
  };
  const laterVal = project.lanes?.later, laterMissing = laterVal == null;
  const laterText = "Later " + (laterMissing ? "—" : laterVal);
  const intakePos = parseInt(intake.label, 10) > 0;
  const intakeColor = intakePos ? t.accent : intake.label === "—" ? t.muted : (t.dim ?? t.muted);
  const intakeText = "Intake " + intake.label;
  row.child(h_flex().h(16).flex_none().items_center().gap(4)
    .child(chip("Now", project.lanes?.now, "now", alpha(t.working, "18"), t.working))
    .child(chip("Next", project.lanes?.next, "next", alpha(t.accent, "16"), t.foreground))
    .child(trainText(laterText, laterMissing ? t.blocked : t.muted,
      laterMissing ? reason("later") : laterText).text_size(11))
    .child(div().flex_1())
    .child(trainText(intakeText, intakeColor, intake.tooltip || intakeText).flex_none().text_size(11)
      .when(intakePos, el => el.font_medium())));

  const showWave = hasWaveTelemetry(train);
  const showSpend = Boolean(budget);
  const tail = showWave || showSpend;
  const clock = showWave ? deliveryCountdown(train?.deadline_ms, now) : { text: "—", next: Infinity };
  if (tail) {
    const line = h_flex().h(16).flex_none().items_center().gap(6);
    if (showWave) {
      const facts = [];
      if (train.wave != null) facts.push(trainText("Wave " + train.wave, t.muted).text_size(11).flex_none());
      const { waves_remaining: left, max_waves: max } = train;
      if (left != null || max != null) {
        const label = left == null ? max + " max" : left + (max == null ? "" : " of " + max) + " left";
        facts.push(trainText(label, deliveryWaveWarning(train) ? t.blocked : t.muted).text_size(11).flex_none());
      }
      if (train.deadline_ms != null) facts.push(trainText(clock.text + " left", t.muted).text_size(11).flex_none());
      if (!facts.length) facts.push(trainText("No wave data", t.muted, reason("train")).text_size(11));
      line.children(facts);
    }
    if (showSpend) {
      if (showWave) line.child(div().flex_1());
      line.child(compactBudget(budget, t).text_size(11));
    }
    row.child(line);
  }
  const height = 20 + 16 + 20 + (issue ? 20 : 0) + (tail ? 20 : 0);
  return { height, next: clock.next };
}

function trainGauge(id, value, cap, color, t, h = 3) {
  const ratio = value == null || !(cap > 0) ? 0 : Math.max(0, Math.min(1, value / cap));
  return div().h(h).rounded(2).bg(t.selected).child(div().id(id).h(h).rounded(2)
    .w(`${ratio * 100}%`).bg(color).transition("width", MOTION));
}

export function deliveryCell(label, value, tip, color, t) {
  return v_flex().flex_1().min_w(0).child(trainText(label, t.muted).text_size(11))
    .child(trainText(String(value ?? "—"), color, tip).font_medium());
}

function drawBriefPipeline(id, project, intake, reason, t) {
  const box = v_flex().id(id + "-briefs").p(6).gap(4).rounded(5).bg(alpha(t.foreground, "05"));
  const nowVal = project.lanes?.now, nextVal = project.lanes?.next;
  const flight = (typeof nowVal === "number" ? nowVal : "—") + " in flight"
    + (typeof nextVal === "number" && nextVal > 0 ? " · " + nextVal + " queued" : "");
  box.child(h_flex().items_center().gap(4)
    .child(div().text_size(11).font_semibold().text_color(t.foreground).child("Briefs"))
    .child(div().flex_1())
    .child(div().text_size(11).font_medium().text_color(nowVal > 0 ? t.working : t.muted).child(flight)));

  const laneLabels = ["Now", "Next", "Later", "Parked"];
  const tiles = laneFields.map((key, i) => {
    const val = project.lanes?.[key];
    const missing = val == null;
    const activeNow = i === 0 && !missing && val > 0;
    const activeNext = i === 1 && !missing && val > 0;
    const bg = activeNow ? alpha(t.working, "16")
      : activeNext ? alpha(t.accent, "14")
      : alpha(t.foreground, "05");
    const ring = activeNow ? alpha(t.working, "45")
      : activeNext ? alpha(t.accent, "3d")
      : missing ? alpha(t.blocked, "45")
      : null;
    const lblColor = activeNow ? t.working : activeNext ? t.accent : missing ? t.blocked : (t.dim ?? t.muted);
    const valColor = activeNow ? t.working : activeNext ? t.foreground : missing ? t.blocked : val > 0 ? t.foreground : (t.dim ?? t.muted);
    const tip = missing ? reason(key) : laneLabels[i] + " " + val;
    return v_flex().flex_1().min_w(0).px(5).py(4).rounded(4).bg(bg)
      .when(Boolean(ring), el => el.border(1).border_color(ring))
      .tooltip(tip)
      .child(div().text_size(11).font_medium().text_color(lblColor).child(laneLabels[i]))
      .child(trainText(missing ? "—" : String(val), valColor, tip).text_size(15).font_semibold());
  });
  box.child(h_flex().gap(4).children(tiles));

  const segTones = [t.working, t.accent, alpha(t.foreground, "38"), alpha(t.foreground, "1c")];
  const positive = laneFields.map((key, i) => ({ count: project.lanes?.[key] ?? 0, color: segTones[i] }))
    .filter(s => typeof s.count === "number" && s.count > 0);
  if (positive.length) {
    box.child(h_flex().id(id + "-pipeline").h(5).rounded(2).overflow_hidden().gap(1).bg(alpha(t.foreground, "08"))
      .children(positive.map(({ count, color }) =>
        div().flex_1().flex_grow(count).h(5).rounded(2).bg(color))));
  }

  const intakeNames = ["Incoming", "Pending", "Held", "Notes"];
  const allZero = intakeFields.every(k => project.inbox?.[k] === 0);
  if (allZero) {
    box.child(div().text_size(11).text_color(t.dim ?? t.muted).tooltip(intake.tooltip).child("Intake 0"));
  } else {
    const chips = [];
    intakeFields.forEach((k, i) => {
      const v = project.inbox?.[k];
      if (v === 0) return;
      const unknown = v == null;
      chips.push(div().px(5).py(1).rounded(4).flex_none()
        .bg(unknown ? alpha(t.foreground, "08") : alpha(t.accent, "14"))
        .text_color(unknown ? t.muted : t.foreground)
        .child(intakeNames[i] + " " + (unknown ? "—" : v)));
    });
    const positiveTotal = parseInt(intake.label, 10) > 0;
    const head = div().font_semibold().flex_none().text_color(positiveTotal ? t.accent : t.muted)
      .child("Intake " + intake.label);
    if (chips.length <= 2) {
      box.child(h_flex().items_center().gap(4).text_size(11).tooltip(intake.tooltip).child(head).children(chips));
    } else {
      box.child(v_flex().gap(3).text_size(11).tooltip(intake.tooltip)
        .child(h_flex().items_center().gap(4).child(head).children(chips.slice(0, 2)))
        .child(h_flex().items_center().gap(4).children(chips.slice(2))));
    }
  }
  return box;
}

export function drawDeliveryTrain(row, id, project, reason, now, t, {
  alertsBlock = null, notesBlock = null, intake = { label: "0", tooltip: "" }, ps,
} = {}) {
  const { train, budget } = project;
  row.child(trainTitle(project, reason, t, ps));
  if (alertsBlock) row.child(alertsBlock);
  row.child(drawBriefPipeline(id, project, intake, reason, t));

  const showWave = hasWaveTelemetry(train);
  const clock = showWave ? deliveryCountdown(train?.deadline_ms, now) : { text: "—", next: Infinity };
  if (showWave) {
    const left = train?.waves_remaining, max = train?.max_waves;
    const warn = deliveryWaveWarning(train);
    const unknown = reason("train");
    const hasCounts = train?.wave != null || left != null || max != null;
    const remaining = left == null && max == null ? null
      : (left == null ? max + " max" : left + (max == null ? "" : " of " + max)) + " left";
    const remTip = left == null || max == null ? unknown
      : warn ? (left + " of " + max) + " · Less than 20% of waves remain" : (left + " of " + max);
    const timeText = train?.deadline_ms != null ? clock.text + " left" : "No wall limit";
    const timeTip = train?.deadline_ms != null ? new Date(train.deadline_ms).toISOString()
      : "The train reported no wall-time limit.";
    const waveLine = h_flex().items_center().gap(4).text_size(11);
    if (!hasCounts && train?.deadline_ms == null) {
      waveLine.child(trainText("No wave data", t.muted, unknown));
    } else {
      if (train?.wave != null) waveLine.child(trainText("Wave " + train.wave, t.foreground).font_medium());
      else waveLine.child(trainText("Wave —", t.muted, unknown));
      if (remaining) {
        waveLine.child(div().text_color(t.muted).child("·"))
          .child(trainText(remaining, warn ? t.blocked : t.foreground, remTip));
      }
      waveLine.child(div().flex_1())
        .child(trainText(timeText, t.muted, timeTip).flex_none());
    }
    row.child(v_flex().gap(3).child(waveLine)
      .child(trainGauge(id + "-waves", left, max, warn ? t.blocked : t.working, t, 3)));
  }

  const spend = quietBudget(budget, t);
  if (spend) row.child(spend);
  if (notesBlock) row.child(notesBlock);
  return clock.next;
}
