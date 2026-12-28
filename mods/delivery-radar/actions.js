import { checking, focused, run, shared, props, notify, openOverlay } from "herdr";
import { focusAgent, focusPane } from "./zoom.js";
import { detailsFor } from "./details.js";
import { t3Options } from "./layout-options.js";
import { KEY } from "./store.js";
import { pin, pinList, pinRevision, unpin, putBack } from "./pins.js";

export function inboxActions(view, model) {
  const { every, viewing, term, napUntil, wake, state, settledAt, busy, leading: cards } = model;
  // A row moving away from under the pointer reports no leave.
  const away = (a, cx) => {
    if (view.hovered !== a.address) return;
    view.hovered = null;
    detailsFor(view, null, cx);
  };
  // Undo puts back only the pins it took, where they were: pins made since stay (pins.js).
  const repin = putBack;
  const pinRow = (a, cx, order = null) => {
    const fresh = !pinList().includes(a.address);
    pin(a.address, () => { if (napUntil(a)) wake(a, cx); }, order);
    if (settledAt(a)) {
      away(a, cx);
      view.setLabel("settled", a.address, "", cx);
    }
    const revision = pinRevision(a.address);
    if (fresh) view.remember("Pinned", 1, () => {
      if (pinRevision(a.address) === revision) unpin([a.address]);
    }, cx);
  };
  const wakeRow = (a, cx) => {
    if (!pinList().includes(a.address)) view.markReturned(a, viewing(a));
    wake(a, cx);
  };
  const unpinRow = (address, cx) => {
    const before = [...pinList()], took = [address];
    if (!before.includes(address)) return;
    unpin(took);
    const revision = pinRevision(address);
    view.remember("Unpinned", 1, () => {
      if (pinRevision(address) === revision) repin(before, took);
    }, cx);
  };
  // Brought back, it's news again: the top of the list.
  const unsettle = (a, cx) => {
    away(a, cx);
    view.setLabel("settled", a.address, "", cx);
    view.markReturned(a, viewing(a));
  };
  const go = (a) => a.mod ? focusPane(a.pane) : focusAgent(a.address);
  // Putting away the agent in view moves on to the next card down the list, from the top past the end, as T3 does;
  // one in the background moves nothing.
  const moveOn = (xs) => {
    const i = cards.findIndex(viewing);
    if (i < 0 || !xs.includes(cards[i])) return false;
    // With a Home in the layout, that's where it lands: what to look at next stays the person's to say; unless they chose
    // the next card (the layout's after_away option), and Home once none is left. Review goes back the tab bar's way.
    const home = props()?.home;
    if (home && cards[i].mod) return false;
    const next = home && t3Options().afterAway !== "next" ? null : [...cards.slice(i + 1), ...cards.slice(0, i)].find((a) => !xs.includes(a));
    if (next) go(next);
    else if (home) run(home);
    return Boolean(next || home);
  };
  // Undoing what took an agent off the screen brings it back, while Home is still where that left the person.
  const bringBack = (a) => { if (a && props()?.home && focused()?.space === shared(KEY.home)) go(a); };
  // Settling ends a snooze and a pin, as T3's. A mod pane closes, once the view has moved on from it.
  const settle = (xs, cx) => {
    const panes = xs.filter((a) => a.mod), kept = xs.filter((a) => !a.mod), seen = kept.find(viewing);
    for (const a of xs) away(a, cx);
    const naps = new Map(kept.map((a) => [a, napUntil(a)]));
    const before = [...pinList()];
    const took = kept.map((a) => a.address);
    unpin(took);
    const revisions = new Map(took.map(p => [p, pinRevision(p)]));
    const unchanged = p => revisions.get(p) === pinRevision(p);
    if (kept.length) {
      const batch = {};
      const restoreNews = (address) => {
        const saved = view.settleNews.get(address);
        if (saved?.batch !== batch || !view.changed[address]) return;
        view.settleNews.delete(address);
        Object.assign(view.changed[address], saved.flags);
        localStorage.setItem("changes", JSON.stringify(view.changed));
      };
      let undone = false;
      const failed = new Set();
      const note = view.remember("Settled", kept.length, () => {
        undone = true;
        const settled = kept.filter((a) => !failed.has(a.address));
        repin(before, settled.map((a) => a.address).filter(unchanged));
        for (const a of settled) {
          restoreNews(a.address);
          view.setLabel("settled", a.address, "", cx);
          if (naps.get(a) > Date.now()) view.setLabel("snoozed", a.address, String(naps.get(a)), cx);
        }
        bringBack(seen && !failed.has(seen.address) ? seen : null);
      }, cx);
      for (const a of kept) {
        const label = `${Date.now()}:${term.get(a.address)?.turn ?? 0}`;
        const { returned, defer, unseen } = view.changed[a.address] ?? {};
        if (returned || unseen) view.settleNews.set(a.address, { batch, label, flags: { returned, defer, unseen } });
        else view.settleNews.delete(a.address);
        view.setLabel("settled", a.address, label, cx, () => {
          failed.add(a.address);
          if (!undone) restoreNews(a.address);
          if (!undone && unchanged(a.address) && before.includes(a.address)) repin(before, [a.address]);
          note.drop(1, cx);
        });
        if (naps.get(a)) wake(a, cx);
      }
    }
    const moved = moveOn(xs);
    for (const a of panes) run(props()?.home ? `t3-tabs.close-pane:${a.pane}` : "pane.close", props()?.home ? undefined : { pane: a.pane });
    return moved;
  };
  const snooze = (a, at, cx) => {
    const seen = viewing(a);
    const note = view.remember("Snoozed", 1, () => { wake(a, cx); if (seen) bringBack(a); }, cx);
    view.setLabel("snoozed", a.address, String(at), cx, () => note.drop(1, cx));
    // The card moves away without a pointer-leave event, for it or for the clock under the pointer.
    view.napMenu = view.hovered = view.hot = null;
    detailsFor(view, null, cx);
    moveOn([a]);
  };
  // As T3's pick: a duration counts from the click; a time that passed since the menu was drawn is refused.
  const pick = (a, p, cx) => {
    if (p.custom) {
      if (checking()) return;
      // A dialog covers the card, and nothing reports leaving it until the pointer moves.
      view.napMenu = view.hovered = view.hot = null;
      detailsFor(view, null, cx);
      openOverlay({ mod: "delivery-radar", kind: "dialog", frame: "none", width: 384, props: { customSnooze: a.address } });
      return;
    }
    const at = p.hours ? Date.now() + p.hours * 3600000 : p.at;
    if (at > Date.now()) return snooze(a, at, cx);
    view.napAt = -1;
    notify({ title: "Couldn't snooze the agent", body: "That time has passed. Choose another.", level: "warning" });
  };
  // Called with a fresh model when the Custom dialog answers. Its tree may now need the person.
  const customSnooze = (answer, cx) => {
    if (checking()) return;
    const i = answer.lastIndexOf(":"), at = Number(answer.slice(i + 1)), a = every.find((x) => x.address === answer.slice(0, i));
    if (a && term.has(a.address) && state(a) !== "blocked" && at > Date.now()) snooze(a, at, cx);
  };

  // The settle key: the agent in view, as its card's Settle (finished) or its settled row's undo.
  const settleInView = (cx) => {
    const a = every.find(viewing);
    if (!a) return;
    if (settledAt(a)) unsettle(a, cx);
    else if (!busy(a)) settle([a], cx);
  };

  return { away, pinRow, wakeRow, unpinRow, unsettle, go, settle, pick, customSnooze, settleInView };
}
