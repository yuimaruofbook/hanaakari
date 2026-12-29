// What the window shows and remembers. Change it only through set(), except for `messages` (see there).
import { useSyncExternalStore } from "react";

const saved = (key, fallback) => localStorage.getItem(key) ?? fallback;

export const app = {
  config: null,       // from the window: port, sizes, loading
  chats: [],          // the saved ones: {id, title}
  prompts: [],        // reusable slash-command prompts: {name, content}
  chatId: null,
  messages: [],       // the conversation as the model gets it; changed in place, the screen shows `turns`
  turns: [],          // one per request: {id, text, files, thoughts, steps, answer, live, status, approval, error, stats, diagnosis}
  generating: false,
  allowAll: false,    // "allow for this chat"
  draft: "", attached: [],  // attached: {name, text}
  problem: "",        // shown at the composer
  awake: false, waking: 0, loadedSize: null, gpu: null,
  // Settings; the keys are those of version 1.
  folder: saved("folder", ""),
  mode: saved("mode", "ask"),
  effort: saved("effort", "medium"),
  loops: saved("loops", "1"),
  web: saved("web", "on"),
  context: saved("context", ""),
  temperature: saved("temperature", "0.6"),
  theme: saved("collider-theme", "light"),
  lang: saved("lang", "en")
};

const listeners = new Set();
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

export function set(patch) {
  Object.assign(app, patch);
  listeners.forEach((listener) => listener());
}
export function setting(key, value) {
  localStorage.setItem(key === "theme" ? "collider-theme" : key, value);
  set({ [key]: value });
}
/* `pick` must return a part of the state itself or a plain value, not a new object. */
export const useApp = (pick) => useSyncExternalStore(subscribe, () => pick(app));

/* ---- The turn that is being worked on: always the last one ---- */
let count = 0;
export const newTurn = (text, files = []) => ({ id: ++count, text, files, thoughts: "", steps: [], answer: "" });
export function show(patch) {
  const turn = app.turns.at(-1);
  set({ turns: [...app.turns.slice(0, -1), { ...turn, ...(typeof patch === "function" ? patch(turn) : patch) }] });
}
/* A tool call {name, target, state} or a remark {note}. Returns a function that changes it. */
export function addStep(step) {
  const key = ++count;
  show((turn) => ({ steps: [...turn.steps, { ...step, key }] }));
  return (patch) => show((turn) => ({ steps: turn.steps.map((s) => s.key === key ? { ...s, ...patch } : s) }));
}
/* The line that says what is going on. Its clock starts again when `key` changes. */
export function setStatus(text, preview = "", key = text) {
  show((turn) => ({ status: { text, preview, key, since: turn.status?.key === key ? turn.status.since : Date.now() } }));
}
