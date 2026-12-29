import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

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

export function deliveryWaveWarning(train) {
  return train?.waves_remaining != null && train.max_waves > 0 && train.waves_remaining / train.max_waves < 0.2;
}

export function drawDeliveryTrain(row, { train, budget }, reason, now, t) {
  const line = (text, tip = text, color = t.muted) =>
    div().text_size(11).truncate().text_color(color).tooltip(tip).child(text);
  const state = train?.state ?? "—";
  const evidence = !train || state === "unverified" ? reason("train") : null;
  const tip = [...new Set([evidence, train?.reason].filter(Boolean))].join(" · ") || state;
  const paused = train?.paused;
  row.child(h_flex().gap(6).items_center()
    .child(line("Train " + state, tip, t.foreground))
    .child(line("Paused " + (paused == null ? "—" : paused ? "yes" : "no"),
      paused == null ? reason("paused") : undefined, paused ? t.blocked : t.muted)));

  const clock = deliveryCountdown(train?.deadline_ms, now);
  const waves = "W" + (train?.wave ?? "—") + " · " + (train?.waves_remaining ?? "—") + "/" +
    (train?.max_waves ?? "—") + "w · " + clock.text;
  const warn = deliveryWaveWarning(train);
  row.child(line(waves, waves + (warn ? " · Less than 20% of waves remain" : ""), warn ? t.blocked : t.muted)
    .bg(t.selected).rounded(4).px(4));

  if (!budget) row.child(line("Budget —", reason("budget")));
  else {
    const usd = n => n === null ? "—" : "$" + n.toFixed(2);
    row.child(line(budget.paused ? "Budget paused" : "Budget active", undefined, budget.paused ? t.blocked : t.muted));
    for (const window of ["daily", "weekly"]) {
      const { used, cap } = budget[window + "_usd"];
      row.child(line(window + " USD " + usd(used) + " / " + usd(cap)));
    }
    for (const { window, metric, level, used, cap, percentage } of budget.signals) {
      const format = metric === "usd" ? usd : String;
      const label = [window, metric, level, format(used), "/", format(cap), Number(percentage.toFixed(2)) + "%"].join(" ");
      row.child(line(label, label, level === "paused" ? t.ansi1 : t.blocked));
    }
  }
  return clock.next;
}
