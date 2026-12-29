import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { statusMark } from "./status-mark.js";
import { MOTION } from "./motion.js";
import { deliveryWaveWarning } from "./delivery-model.js";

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

function trainExplanation(train, reason) {
  const evidence = reason("train", train?.reason || "Unavailable");
  return [...new Set([evidence, train?.reason].filter(Boolean))].join(" · ");
}

function trainTitle({ project, train }, reason, t) {
  const state = train?.state;
  const label = state ? state[0].toUpperCase() + state.slice(1) : "—";
  const tip = !train || state === "unverified" ? trainExplanation(train, reason) : train.reason || label;
  const color = { running: t.working, held: t.blocked, crashed: t.ansi1 }[state] ?? t.muted;
  return h_flex().h(20).flex_none().items_center().gap(4)
    .child(trainText(project, t.foreground).flex_1().text_size(14).font_medium())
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
    : trainText(amounts, t.muted);
}

export function compactTrain(row, project, reason, now, t) {
  const { train, budget } = project;
  const clock = deliveryCountdown(train?.deadline_ms, now);
  row.child(trainTitle(project, reason, t));
  if (train) {
    const facts = [];
    if (train.wave != null) facts.push(trainText("Wave " + train.wave, t.muted));
    const { waves_remaining: left, max_waves: max } = train;
    if (left != null || max != null) {
      const label = left == null ? max + " max" : left + (max == null ? "" : " of " + max) + " left";
      facts.push(trainText(label, deliveryWaveWarning(train) ? t.blocked : t.muted));
    }
    if (train.deadline_ms != null) facts.push(trainText(clock.text + " left", t.muted).flex_none());
    if (!facts.length) facts.push(trainText("No wave data", t.muted, trainExplanation(train, reason)));
    row.child(h_flex().items_center().h(16).gap(8).children(facts));
  }
  if (budget) row.child(compactBudget(budget, t).h(16));
  // Title and vertical padding, then a 16px line and 4px gap per optional fact row.
  const height = 20 + 2 * 8 + (train ? 20 : 0) + (budget ? 20 : 0);
  return { height, next: clock.next };
}

function trainGauge(id, value, cap, color, t) {
  const ratio = value == null || !(cap > 0) ? 0 : Math.max(0, Math.min(1, value / cap));
  return div().h(4).rounded(2).bg(t.selected).child(div().id(id).h(4).rounded(2)
    .w(`${ratio * 100}%`).bg(color).transition("width", MOTION));
}

export function deliveryCell(label, value, tip, color, t) {
  return v_flex().flex_1().min_w(0).child(trainText(label, t.muted).text_size(11))
    .child(trainText(String(value ?? "—"), color, tip).font_medium());
}

export function drawDeliveryTrain(row, id, project, reason, now, t) {
  const { train, budget } = project;
  row.child(trainTitle(project, reason, t));
  const clock = deliveryCountdown(train?.deadline_ms, now);
  const left = train?.waves_remaining, max = train?.max_waves;
  const warn = deliveryWaveWarning(train);
  const unknown = trainExplanation(train, reason);
  const timeTip = train?.deadline_ms != null ? new Date(train.deadline_ms).toISOString()
    : train ? "The train reported no wall-time limit." : unknown;
  const remaining = left == null && max == null ? "—" : (left ?? "—") + " of " + (max ?? "—");
  row.child(h_flex().gap(4)
    .child(deliveryCell("Wave", train?.wave, train?.wave == null ? unknown : undefined, t.foreground, t))
    .child(deliveryCell("Waves left", remaining, left == null || max == null ? unknown
      : warn ? remaining + " · Less than 20% of waves remain" : remaining, warn ? t.blocked : t.foreground, t))
    .child(deliveryCell("Time left", clock.text, timeTip, t.foreground, t)))
    .child(trainGauge(id + "-waves", left, max, warn ? t.blocked : t.working, t));

  if (!budget) row.child(trainText("No budget data", t.muted, reason("budget")));
  else {
    if (budget.paused) row.child(trainText("Budget paused", t.ansi1));
    for (const [key, label] of budgetWindows) {
      const { used, cap } = budget[key + "_usd"];
      const signal = leadingSignal(budget.signals.filter(s => s.window === key && s.metric === "usd"));
      const text = label + " " + usd(used) + (cap == null ? " · no cap" : " / " + usd(cap));
      row.child(trainText(text, signal ? budgetTone(signal, t) : t.foreground,
        cap == null ? text + " · A run cap can still apply." : text));
      if (cap != null) row.child(trainGauge(id + "-" + key, used, cap, budgetTone(signal, t), t));
    }
    for (const signal of budget.signals) row.child(trainText(signalText(signal), budgetTone(signal, t)));
  }
  return clock.next;
}
