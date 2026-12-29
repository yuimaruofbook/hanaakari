// The saved chats, attached files, the working folder, and the diagnosis of an answer.
import { begin, end, stepOf, stop, turnStart } from "./agent.js";
import { t } from "./i18n.js";
import { api, complete, wakeEarly } from "./model.js";
import { app, newTurn, set, setting, show } from "./store.js";

const ATTACHED = /<attached_file name="([^"]*)">\n[\s\S]*?\n<\/attached_file>\s*/g;

/* ---- Reusable prompts ---- */
export async function refreshPrompts() {
  try {
    set({ prompts: await api.list_prompts() });
  } catch { /* ignore */ }
}

/* ---- History ---- */
export async function refreshHistory() {
  set({ chats: await api.list_chats() });
}
let saving = Promise.resolve();
/* One after the other, so that an older state never overwrites a newer one. */
export function saveChat() {
  if (!app.chatId) set({ chatId: Date.now().toString(36) + Math.random().toString(36).slice(2, 8) });
  const { chatId, messages } = app;
  saving = saving.then(async () => {
    try {
      await api.save_chat(chatId, messages);
      await refreshHistory();
    } catch (err) {
      set({ problem: t("key_036", err.message || err) });
    }
  });
}
export async function newChat() {
  await stop();
  set({ chatId: null, messages: [], turns: [], allowAll: false, problem: "" });
}
export async function openChat(id) {
  await stop();
  await saving;  // an older state on the disk would replace the newest messages
  const messages = await api.load_chat(id);
  await newChat();
  set({ chatId: id, messages, turns: turnsOf(messages) });
}
export async function deleteChat(id) {
  if (id === app.chatId) await newChat();
  await saving;  // or it would be written again
  await api.delete_chat(id);
  refreshHistory();
}
/* What the screen showed when these messages were written. */
function turnsOf(messages) {
  const turns = [];
  for (const m of messages) {
    if (m.role === "user" && !m.auto) {
      const names = [...m.content.matchAll(ATTACHED)].map((match) => match[1]);
      turns.push(newTurn(m.content.replace(ATTACHED, ""), names));
    }
    const turn = turns.at(-1);
    if (m.role === "summary") turn.steps.push({ note: t("key_017"), key: turn.steps.length });
    if (m.role !== "assistant") continue;
    if (m.reasoning_content) turn.thoughts += (turn.thoughts && "\n\n") + m.reasoning_content;
    for (const call of m.tool_calls || []) {
      const result = messages.find((r) => r.tool_call_id === call.id)?.content ?? "";
      turn.steps.push({ ...stepOf(call, result), key: turn.steps.length });
    }
    turn.answer = m.content;
  }
  return turns;
}

/* ---- Attached files ---- */
async function readText(file) {
  if (file.size > 2_000_000) throw new Error(t("key_037"));
  const bytes = await file.arrayBuffer().catch(() => { throw new Error(t("key_038")); });
  if (!new Uint8Array(bytes).includes(0)) {
    for (const encoding of ["utf-8", "shift_jis"]) {
      try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { /* the next one */ }
    }
  }
  throw new Error(t("key_039"));
}
export async function attach(files) {
  const read = [], problems = [];
  for (const file of files) {
    try { read.push({ name: file.name, text: await readText(file) }); } catch (err) { problems.push(`${file.name}: ${err.message}`); }
  }
  set({ attached: [...app.attached, ...read], problem: problems.join(" / ") });
  if (read.length) wakeEarly();
}
export const detach = (file) => set({ attached: app.attached.filter((f) => f !== file) });

/* ---- Working folder ---- */
export function showFolder(path) {
  setting("folder", path);
  set({ allowAll: false });
}
export async function pickFolder() {
  const path = await api.pick_folder();
  if (path) showFolder(path);
}
export async function useFolder(path) {
  showFolder(await api.set_folder(path));
}

/* ---- Prompt diagnosis: the judge of NousResearch/hermes-agent-self-evolution (evolution/core/fitness.py), report only ---- */
const judgePrompt = () => `Evaluate an agent's response against an expected-behavior rubric.

Score the response on three dimensions (0.0 to 1.0 each):
1. correctness: Did the response correctly address the task?
2. procedure_following: Did it take the approach the rubric expects?
3. conciseness: Was it appropriately concise without omitting important info?

Then give specific, actionable feedback: what the response got wrong or missed relative to the rubric, phrased so the agent's instructions could be revised to fix it. Judge the response only against the task and rubric. tool_results is what the agent really looked up before answering: facts found there are verified.

Return only JSON: {"correctness": 0.0, "procedure_following": 0.0, "conciseness": 0.0, "feedback": "..."}. Write feedback in ${t("key_144")}.`;

/* Judges the last answer. */
export async function diagnose() {
  if (app.generating) return;
  const start = turnStart(), task = app.messages[start], answer = app.messages.at(-1);
  // Without these the judge calls facts the model looked up unverified.
  const evidence = app.messages.slice(start).filter((m) => m.role === "tool").map((m) => `[${m.name}] ${m.content.slice(0, 800)}`).join("\n\n");
  const clip = (s) => s.length > 8000 ? s.slice(0, 4000) + "\n[...]\n" + s.slice(-4000) : s;
  show({ diagnosis: { running: true } });
  const signal = begin();
  let diagnosis;
  try {
    const rubric = await api.instructions();
    const resp = await complete({
      messages: [{ role: "system", content: judgePrompt() }, { role: "user", content:
        `<task_input>\n${clip(task.content)}\n</task_input>\n\n<expected_behavior>\n${rubric}\n</expected_behavior>\n\n<tool_results>\n${evidence || "none"}\n</tool_results>\n\n<agent_output>\n${answer.content}\n</agent_output>` }],
      response_format: { type: "json_object" }, reasoning_effort: "low", temperature: 0, max_tokens: 4096,
    }, signal);
    const r = JSON.parse((await resp.json()).choices[0].message.content);
    const scores = [r.correctness, r.procedure_following, r.conciseness].map(Number);
    if (scores.some((s) => !(s >= 0 && s <= 1))) throw new Error(t("key_040"));
    diagnosis = { scores, total: 0.5 * scores[0] + 0.3 * scores[1] + 0.2 * scores[2], feedback: String(r.feedback) };
  } catch (err) {
    diagnosis = { problem: err.name === "AbortError" ? t("key_041") : t("key_042", err.message || err) };
  }
  show({ diagnosis });
  end();
}
