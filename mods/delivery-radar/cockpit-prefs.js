import { readLocal } from "./store.js";

const cockpitKey = "cockpit.preferences";
const cockpitOptions = {
  view: ["overview", "delivery"],
  trains: ["active", "all", "off"],
  sort: ["attention", "name"],
  cadence: ["standard", "relaxed", "manual"],
};

export function cockpitPreferences(value = readLocal(cockpitKey, {})) {
  return Object.fromEntries(Object.entries(cockpitOptions).map(([key, choices]) =>
    [key, choices.includes(value?.[key]) ? value[key] : choices[0]]));
}

export function saveCockpit(value) {
  const prefs = cockpitPreferences(value);
  localStorage.setItem(cockpitKey, JSON.stringify(prefs));
  return prefs;
}
