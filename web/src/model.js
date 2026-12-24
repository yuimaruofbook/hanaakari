// Loading the model, the context size, and asking it.
import { app, set } from "./store.js";

export const SLOW_TOKENS = 15000;   // from here on, reading takes long enough to say so
export const AUTOMATIC = ["16K", "32K", "64K", "131K"];  // "automatic" takes the smallest that fits; each step up is a reload
export const LARGE = AUTOMATIC.at(-1);
const REPLY_TOKENS = { none: 3000, low: 5000, medium: 7000, high: 15000, xhigh: 16384 };  // thinking and answer

/* The functions of the window (src/api.rs): api.name(...) returns a promise. A test can put its own in place of one. */
const waiting = new Map();
let calls = 0;
export const api = new Proxy({}, {
  get: (own, name) => own[name] ?? ((...args) => new Promise((resolve, reject) => {
    waiting.set(++calls, [resolve, reject]);
    window.ipc.postMessage(JSON.stringify([calls, name, args]));
  })),
});
export function answer(id, error, value) {
  const [resolve, reject] = waiting.get(id);
  waiting.delete(id);
  if (error === null) resolve(value); else reject(new Error(error));
}

const url = (path) => `http://127.0.0.1:${app.config.port}${path}`;

export async function refreshStatus() {
  try {
    const status = await (await fetch(url("/api/status"))).json();
    set({ awake: true, gpu: { name: status.gpu_name, used: status.gpu_memory_used_gb ?? status.phys_footprint_gb } });
  } catch {
    set({ awake: false, gpu: null });
  }
}

/* ---- Loading: on the first keystroke, or at the latest when a message is sent ---- */
let wakeFailed = false;
export async function wake(size = sizeFor(0)) {
  set({ waking: app.waking + 1 });
  try {
    wakeFailed = true;
    await api.wake(size);
    wakeFailed = false;
    set({ loadedSize: size, awake: true });
  } finally {
    set({ waking: app.waking - 1 });
    if (!app.waking) refreshStatus();
  }
}
export function wakeEarly() {
  if (!app.awake && !app.waking && !wakeFailed) wake().catch(() => {});
}
export async function release() {
  await api.release();
  await refreshStatus();
}

/* ---- Context size ---- */
/* Upper estimate: about 1 token per Japanese character and 0.25 to 0.5 per ASCII character. */
export const tokensIn = (text) => text.length - (text.match(/[\x00-\x7f]/g) || []).length / 2;
export const tokensOf = (messages) => messages.reduce((n, m) => n + tokensIn(m.content) + tokensIn(m.reasoning_content || "")
  + (m.tool_calls ? tokensIn(JSON.stringify(m.tool_calls)) : 0), 0);
/* What a conversation may take up; the rest is room for thinking and the reply. */
export function budgetOf(size) {
  const { tokens } = app.config.sizes[size];
  return Math.max(tokens / 2, tokens - REPLY_TOKENS[app.effort]);
}
export function sizeFor(tokens) {
  if (app.context) return app.context;
  if (app.awake && app.loadedSize && budgetOf(app.loadedSize) >= tokens) return app.loadedSize;  // a change would cost a reload
  // Files and web pages soon need more than the smallest sizes.
  const sizes = AUTOMATIC.slice(app.folder ? 2 : app.web === "on" ? 1 : 0);
  return sizes.find((size) => budgetOf(size) >= tokens) || LARGE;
}

/* ---- Asking ---- */
export function orAbort(promise, signal) {
  return Promise.race([promise, new Promise((_, no) => {
    const stop = () => no(new DOMException("aborted", "AbortError"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  })]);
}

export async function complete(body, signal) {
  await orAbort(wake(sizeFor(tokensOf(body.messages) + (body.tools ? tokensIn(JSON.stringify(body.tools)) : 0))), signal);
  const resp = await fetch(url("/v1/chat/completions"), {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "neutrino-2", top_p: 0.95, ...body }),
  });
  if (resp.ok) return resp;
  const text = await resp.text();
  let error = text.slice(0, 300) || `HTTP ${resp.status}`;
  try { error = JSON.parse(text).error.message || error; } catch { /* not JSON */ }
  if (!/exceeds active context window/.test(error)) throw new Error(error);
  throw Object.assign(new Error(`文脈の長さ（${app.loadedSize}）を超えました。入力欄の「文脈」で長さを上げるか、新しい会話で始めてください。`), { tooLong: true });
}
