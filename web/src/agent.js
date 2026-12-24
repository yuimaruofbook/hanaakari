// The working loop: asks the model, runs its tools, and keeps it going until the request is done.
import { AUTOMATIC, LARGE, SLOW_TOKENS, api, budgetOf, complete, orAbort, refreshStatus, sizeFor, tokensIn, tokensOf } from "./model.js";
import { addStep, app, newTurn, set, setStatus, show } from "./store.js";
import { saveChat } from "./chats.js";

const MAX_ROUNDS = { ask: 40, auto: 100 };
const MAX_LOOKUPS = { ask: 6, auto: 12 };  // rounds on the web per request; the model otherwise keeps searching
const MAX_CHECKS = { ask: 1, auto: 3 };    // "is everything done?" after work on files
const MAX_NUDGES = 4;
const WEB_TOOLS = ["web_search", "open_page"];
const FILE_CHANGES = ["edit_file", "write_file", "move_file", "delete_file"];
const FILE_TOOLS = ["list_files", "search_files", "read_file", ...FILE_CHANGES];
const DECLINED = "The user declined this. Do not try it again; ask what to do instead.";
const NUDGES = {
  empty: "You sent neither an answer nor a tool call. Go on with the next step, or answer if everything is done.",
  cut: "Your reply was cut off because it was too long. Continue exactly where it stopped, without repeating anything.",
  broken: "Your last tool call was cut off or was not valid JSON, so nothing was done. Send it again. If the text is very "
    + "long, write a shorter first version of the file and add the rest with edit_file.",
  report: "Now tell the user in their language, briefly, what you did and how it works.",
};
const LAST_ROUND = "これ以上ツールは使えません。ここまでに分かったこと、できたことだけで、最初の依頼に答えてください。";
const SUMMARIZE = "The conversation gets too long and will be replaced by your summary. Write everything you need to go on from "
  + "the summary alone, in at most 600 words: what the user wants (their words), decisions, each file with what is in it and "
  + "what you changed, facts you found with their URLs, what is done and what is still to do. Do not call tools and do not "
  + "continue the work now.";
const SUMMARY_HEAD = "Summary of the conversation so far. The messages themselves were removed to save space:\n\n";
const checkPrompt = (request) => `Before you finish, compare your work with the request:\n<request>\n${request.slice(0, 4000)}\n</request>\n`
  + "If something is missing, does not work yet or was only announced, do it now with the tools; then "
  + "describe the finished result as a whole, without mentioning this check. If everything is done, reply only DONE (only to this check).";

/* ---- What the screen shows ---- */
const TOOL_NAMES = { web_search: "検索", open_page: "閲覧", list_files: "一覧", search_files: "ファイル内検索", read_file: "読み取り",
  edit_file: "編集", write_file: "書き込み", move_file: "移動", delete_file: "削除" };
function parseArgs(call) {
  const args = call.function.arguments;
  if (typeof args !== "string") return args || {};
  try { return JSON.parse(args) || {}; } catch { return {}; }
}
/* `result` is missing while the tool runs. */
export function stepOf(call, result) {
  const args = parseArgs(call), name = call.function.name, file = args.file ?? args.path;  // path: chats of older versions
  const target = { web_search: args.query, open_page: args.url, list_files: args.pattern || "すべてのファイル", search_files: args.text,
    move_file: `${file} → ${args.to ?? args.new_path}` }[name] ?? file;
  const problem = !result ? "" : result === DECLINED ? "許可しませんでした" : result.startsWith("Error") ? "やり直します"
    : FILE_CHANGES.includes(name) && result.includes("syntax error") ? "構文エラーがあったので直します" : "";
  return { name: TOOL_NAMES[name] || name, target: String(target ?? ""), problem, state: problem ? "error" : result === undefined ? "running" : "complete" };
}
/* The tool call as far as it has been written: which file, how much, and its last lines. Whole files take minutes. */
function showWriting(call) {
  const name = /"name"\s*:\s*"(\w+)"/.exec(call)?.[1], file = /"(?:file|path)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(call)?.[1];
  if (!["write_file", "edit_file"].includes(name)) { setStatus("次の手順を準備しています"); return; }
  const tail = call.slice(-1200).replace(/\\(n|t|"|\\)/g, (_, c) => ({ n: "\n", t: "  " })[c] || c).split("\n").slice(-7).join("\n");
  setStatus(`${file || "ファイル"} を書いています（${call.length.toLocaleString()}文字）`, tail, "writing");
}
/* Shows a card and waits for the user's answer: "yes", "all" or "no". */
async function ask(title, diff, canAllowAll, signal) {
  setStatus("許可を待っています");
  try {
    return await orAbort(new Promise((answer) => show({ approval: { title, diff, canAllowAll, answer } })), signal);
  } finally { show({ approval: undefined }); }
}

/* ---- Tools ---- */
/* After private text entered the chat, a page could trick the model into sending it out inside a URL. An address that
   already appears word for word in a message or a result carries nothing new; any other one needs the user's consent. */
function mayLeak(url) {
  return app.messages.some((m) => FILE_TOOLS.includes(m.name) || (m.role === "user" && m.content.includes("<attached_file ")))
    && !app.messages.some((m) => (m.role === "user" || WEB_TOOLS.includes(m.name)) && m.content.includes(url));
}

async function runTool(call, step, signal) {
  const name = call.function.name, args = parseArgs(call), auto = app.mode === "auto";
  if (FILE_CHANGES.includes(name)) {
    const plan = await api.preview_change(name, args);
    if (plan.error) return plan.error;
    step({ diff: plan.diff });
    // Automatic mode does not ask: the change stays inside the folder, and the old file is kept in backup.
    if (!auto && (!app.allowAll || name === "delete_file")) {
      const answer = await ask(plan.title, plan.diff, name !== "delete_file", signal);
      if (answer === "no") return DECLINED;
      if (answer === "all") set({ allowAll: true });
    }
  } else if (name === "open_page" && mayLeak(String(args.url))) {
    if (auto) return "Error: this address was in no message and no search result, so it was not opened. Find pages with web_search.";
    if (await ask("このページを開きますか？（ファイルの内容が送られないか、URLを確認してください）", String(args.url), false, signal) === "no") return DECLINED;
  }
  const { name: label, target } = stepOf(call);
  setStatus(`${label}: ${target}`);
  const result = await orAbort(api.run_tool(name, args), signal);
  return ["edit_file", "write_file"].includes(name) && result.startsWith("Saved") ? result + await syntaxError(args) : result;
}
/* The model cannot run anything, so this is all it learns about its code. new Function only parses, it runs nothing. */
async function syntaxError(args) {
  const { error, scripts } = await api.check_change(args);
  let problem = error;
  for (const script of scripts) {
    try { new Function(script); } catch (e) { problem = problem || `in a script: ${e.message}`; }
  }
  return problem ? `, but it has a syntax error now: ${problem}. Read the place and fix it.` : "";
}

/* ---- The conversation as the model gets it ---- */
export const turnStart = () => app.messages.findLastIndex((m) => m.role === "user" && !m.auto);
/* A summary stands for everything before it. */
export function modelView(end = app.messages.length) {
  const part = app.messages.slice(0, end), i = part.findLastIndex((m) => m.role === "summary");
  const rest = part.slice(i + 1).map(({ auto, cut, stopped, ...m }) => m);
  return i < 0 ? rest : [{ role: "user", content: SUMMARY_HEAD + part[i].content }, ...rest];
}
/* How large it may get. Work stays within 64K, which is faster and needs less memory; only a long text in a message
   needs more, because a summary would lose it. */
function workLimit() {
  const longest = Math.max(0, ...modelView().filter((m) => m.role === "user").map((m) => tokensIn(m.content)));
  return budgetOf(app.context || (longest > budgetOf("64K") / 2 ? LARGE : "64K"));
}
/* If it is still too large, the oldest tool results are shortened. */
function fitContext(overhead, end) {
  const view = modelView(end), budget = workLimit();
  let total = overhead + tokensOf(view);
  return view.map((m, i) => {
    if (total <= budget || m.role !== "tool" || m.content.length <= 500 || i >= view.length - 2) return m;
    const short = { ...m, content: m.content.slice(0, 500) + "\n[Shortened. Run the tool again if you need the rest.]" };
    total -= tokensOf([m]) - tokensOf([short]);
    return short;
  });
}
export const SUMMARIZED = "会話が長くなったので、ここまでを要約しました";
async function compact(ctx, overhead, request, signal, force) {
  if (!force && overhead + tokensOf(modelView()) < 0.8 * workLimit()) return;
  const fresh = turnStart() === app.messages.length - 1;  // the request is new: it stays as it is, only what came before goes
  const end = fresh ? app.messages.length - 1 : app.messages.length, old = modelView(end);
  if (old.length < 3) return;
  setStatus("会話が長くなったので、ここまでを要約しています");
  let summary = "";
  for (const tool_choice of ctx.tools.length ? ["auto", "none"] : [undefined]) {  // "none" would read everything again
    const resp = await complete({ messages: [{ role: "system", content: ctx.system }, ...fitContext(overhead, end), { role: "user", content: SUMMARIZE }],
      ...(tool_choice ? { tools: ctx.tools, tool_choice } : {}), reasoning_effort: app.effort, temperature: 0.3, max_tokens: 6000 }, signal);
    summary = ((await resp.json()).choices[0].message.content || "").trim();
    if (summary) break;
  }
  if (!summary) return;
  if (!fresh) summary += `\n\nThe request you are working on:\n${request}\n\nGo on with the next step.`;
  app.messages.splice(end, 0, { role: "summary", content: summary });
  addStep({ note: `${SUMMARIZED}（約${Math.round(tokensOf(old)).toLocaleString()} → ${Math.round(tokensIn(summary)).toLocaleString()}トークン）` });
}

/* What the user wants: the new message, with the earlier ones it goes on from after a stop ("continue"). */
function currentRequest(text) {
  let i = turnStart();
  while (app.messages[i - 1]?.stopped) {
    i = app.messages.slice(0, i).findLastIndex((m) => m.role === "user" && !m.auto);
    text = `${app.messages[i].content}\n\n${text}`;
  }
  return text;
}

/* ---- One reply of the model ---- */
/* Shows it while it arrives; `turn` collects what was received even if it is aborted. */
async function streamReply(body, turn, signal, before, quiet) {
  const size = tokensOf(body.messages);
  setStatus(!app.awake ? app.config.loading : sizeFor(size) !== app.loadedSize ? "文脈の長さを変えて読み込み直しています（約30秒）" : quiet ? "やり残しがないか確認しています" : "読んでいます");
  const resp = await complete({ ...body, stream: true }, signal);
  if (!quiet) setStatus(size > SLOW_TOKENS ? "長い内容を読んでいます" : "読んでいます");
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "", lastPaint = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
      let obj;
      try { obj = JSON.parse(line.slice(5)); } catch (e) { continue; }
      if (obj.error) throw new Error(obj.error.message || String(obj.error));
      if (obj.fermion_stats) turn.stats = obj.fermion_stats;
      turn.finish = obj.choices?.[0]?.finish_reason || turn.finish;
      const delta = obj.choices?.[0]?.delta;
      if (!delta) continue;
      turn.think += delta.reasoning_content || "";
      turn.text += delta.content || "";
      turn.writing += delta.tool_text || "";
      for (const c of delta.tool_calls || []) { turn.calls.push({ id: c.id, type: "function", function: c.function }); turn.writing = ""; }
    }
    // Drawing the whole answer again for every token is wasteful; 5 times a second is enough.
    if (performance.now() - lastPaint < 200) continue;
    lastPaint = performance.now();
    if (turn.think) show({ thoughts: turn.think });
    if (turn.writing) showWriting(turn.writing);
    else if (!quiet) {
      setStatus(turn.text ? "答えを書いています" : turn.think ? "考えています" : "読んでいます");
      if (turn.text) show({ answer: before + turn.text });
    }
  }
  if (!turn.finish) throw new Error("モデルからの返事が途切れました");
}

/* Loops 2..k over the finished answer (see src/loops.rs). Each loop sees only the latest answer, not earlier loops, so the
   context does not grow with k. A failed or stopped loop keeps the answer so far. */
async function refine(state, request, base, signal) {
  const k = Number(app.loops), size = tokensOf(base.messages);
  // Without thinking the model copies its answer instead of checking it. But another effort changes the start of the
  // prompt, so a long text would be read again: there it stays as it is.
  const effort = base.reasoning_effort === "none" && size <= SLOW_TOKENS ? "low" : base.reasoning_effort;
  for (let i = 2; i <= k; i++) {
    const note = addStep({ note: `ループ ${i}/${k}: 見直し中…` });
    setStatus("答えを見直しています");
    try {
      const resp = await complete({ ...base, messages: [...base.messages, { role: "assistant", content: state },
        { role: "user", content: await api.loop_condition(request, i, k) }],
        reasoning_effort: effort }, signal);
      const reply = (await resp.json()).choices[0].message.content || "";
      const [next, applied] = await api.loop_update(state, reply, i, k);
      note({ note: `ループ ${i}/${k}: ${applied ? `${applied}か所を修正` : "修正なし（確定）"}` });
      if (!applied) break;
      state = next;
      show({ answer: state });
    } catch (err) {
      note({ note: `ループ ${i}/${k}: ${err.name === "AbortError" ? "停止しました" : `見直せませんでした（${err.message || err}）`}` });
      break;
    }
  }
  return state;
}

/* ---- From the request to the answer ---- */
const newReply = () => ({ think: "", text: "", calls: [], writing: "", finish: "", stats: null });
const replyOf = (turn, more = {}) => ({ role: "assistant", content: turn.text, ...more, ...(turn.think ? { reasoning_content: turn.think } : {}) });
/* The pieces of an answer that was cut off, at the end of the conversation. */
function pieces() {
  let i = app.messages.length, text = "";
  while (app.messages[i - 1]?.auto && app.messages[i - 2]?.cut) { text = app.messages[i - 2].content + text; i -= 2; }
  return { start: i, text };
}

/* Works until the request is done and returns the last reply. `state.turn` is the reply being received. */
async function work(request, signal, state) {
  const ctx = await api.chat_context(app.web === "on"), { messages } = app;
  const overhead = tokensIn(ctx.system + JSON.stringify(ctx.tools));
  let lookups = 0, nudges = 0, checks = 0, failures = 0, previous = "", answered = null, answer = null, force = false;
  for (let round = 0; ; round++) {
    const { mode } = app, last = round >= MAX_ROUNDS[mode];
    await compact(ctx, overhead, request, signal, force);
    force = false;
    const turn = state.turn = newReply();
    const base = {
      messages: [{ role: "system", content: ctx.system }, ...fitContext(overhead), ...(last ? [{ role: "user", content: LAST_ROUND }] : [])],
      ...(ctx.tools.length ? { tools: ctx.tools, tool_choice: last ? "none" : "auto" } : {}),
      reasoning_effort: app.effort, temperature: Number(app.temperature), max_tokens: 16384,
    };
    try {
      await streamReply(base, turn, signal, pieces().text, !!answered);
      failures = 0;
    } catch (err) {
      if (err.name === "AbortError" || ++failures > 2) throw err;
      force = !!err.tooLong;
      addStep({ note: `うまくいかなかったので、やり直します（${err.message || err}）` });
      if (failures === 2) await api.release();  // a fresh start of the model
      set({ awake: failures === 1 && app.awake });
      await orAbort(new Promise((r) => setTimeout(r, 1000)), signal);
      continue;
    }
    if (turn.think) state.thoughts.push(turn.think);

    if (turn.calls.length && !last) {
      answered = null;
      messages.push(replyOf(turn, { tool_calls: turn.calls }));
      if (turn.calls.some((c) => WEB_TOOLS.includes(c.function.name))) lookups++;
      for (const call of turn.calls) {
        const step = addStep(stepOf(call)), started = performance.now();
        let result = WEB_TOOLS.includes(call.function.name) && lookups > MAX_LOOKUPS[mode]
          ? "Error: no more web lookups for this request. Go on with what you have found." : await runTool(call, step, signal);
        const same = JSON.stringify([call.function, result]);
        if (same === previous) result += "\nYou just did exactly this. Do something else.";
        previous = same;
        step({ ...stepOf(call, result), seconds: (performance.now() - started) / 1000 });
        messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content: result });
      }
      saveChat();
      continue;
    }

    if (answered) {  // the check found nothing left to do: the answer before it counts
      messages.length = answered.at;
      return { turn: answered.turn, base };
    }
    const done = /^\W*DONE\W*$/i.test(turn.text);
    if (done && answer && !messages.slice(answer.at).some((m) => FILE_CHANGES.includes(m.name))) {
      return { turn: { ...turn, text: answer.turn.text }, base };  // it looked again and changed nothing
    }
    // A call that could not be read arrives as plain text.
    const problem = turn.writing ? "broken" : done ? "report" : turn.finish === "length" ? "cut" : turn.text.trim() ? "" : "empty";
    if (problem && !last && nudges < MAX_NUDGES) {
      nudges++;
      if (problem === "cut") messages.push(replyOf(turn, { cut: true }));
      messages.push({ role: "user", content: NUDGES[problem], auto: true });
      continue;
    }
    if (problem === "broken") turn.text = "";
    if (done) turn.text = "終わりました。";
    const joined = pieces();
    turn.text = joined.text + turn.text;
    messages.length = joined.start;

    const worked = messages.slice(turnStart()).some((m) => FILE_TOOLS.includes(m.name)) || /```/.test(turn.text);
    if (app.folder && worked && !last && turn.text && checks < MAX_CHECKS[mode]) {
      checks++;
      answered = answer = { turn, at: messages.length };
      show({ answer: turn.text });
      messages.push(replyOf(turn), { role: "user", content: checkPrompt(request), auto: true });
      continue;
    }
    return { turn, base };
  }
}

let controller = null;
const idleWaiters = [];
/* Resolves the moment the running turn has ended, before a new one can start. */
export function stop() {
  if (!app.generating) return Promise.resolve();
  return new Promise((resolve) => { idleWaiters.push(resolve); controller.abort(); });
}
export function begin() {
  controller = new AbortController();
  set({ generating: true });
  return controller.signal;
}
export function end() {
  set({ generating: false });
  idleWaiters.splice(0).forEach((resolve) => resolve());
  refreshStatus();
}

export async function sendMessage(text) {
  text = text.trim();
  const files = app.attached;
  if ((!text && !files.length) || app.generating) return;
  const { messages } = app;
  const content = files.map((f) => `<attached_file name="${f.name}">\n${f.text}\n</attached_file>\n\n`).join("") + text;
  messages.push({ role: "user", content });
  set({ draft: "", attached: [], problem: "", turns: [...app.turns, { ...newTurn(text, files.map((f) => f.name)), live: true }] });
  const signal = begin(), state = { turn: newReply(), thoughts: [] };
  let turn, error = "", stopped = false;
  try {
    const done = await work(currentRequest(text || content), signal, state);
    turn = done.turn;
    show({ thoughts: state.thoughts.join("\n\n"), answer: turn.text });
    if (turn.text) turn.text = await refine(turn.text, text, done.base, signal);
    else error = "回答が得られませんでした。質問を具体的にして、もう一度お試しください。";
  } catch (err) {
    stopped = err.name === "AbortError";
    if (!stopped) error = err.message || String(err);
    turn = state.turn;
    if (turn.think && state.thoughts.at(-1) !== turn.think) state.thoughts.push(turn.think);
    // What was done so far stays in the conversation, so that the user can simply ask to go on.
    const done = new Set(messages.map((m) => m.tool_call_id));
    const open = messages.slice(turnStart()).flatMap((m) => m.tool_calls || []).filter((c) => !done.has(c.id));
    for (const c of open) messages.push({ role: "tool", tool_call_id: c.id, name: c.function.name, content: "Error: stopped before it ran" });
    const checking = messages.at(-1).auto && messages.at(-1).content.startsWith("Before you finish");
    if (checking) turn = { ...newReply(), text: messages.at(-2).content, think: messages.at(-2).reasoning_content || "" };
    while (messages.at(-1).auto) messages.length -= checking || messages.at(-2).cut ? 2 : 1;
    if (turn.calls.length || turn.writing) turn.text = "";  // it only introduced the call
    if (!turn.text && messages.length > turnStart() + 1) {
      turn.text = `（${stopped ? "停止しました" : "途中で止まりました"}。「続けて」と送ると、続きから再開します）`;
    }
  }
  api.close_browser();
  show(({ steps }) => ({
    live: false, status: undefined, error, stats: turn.stats, thoughts: state.thoughts.join("\n\n"),
    answer: turn.text || (error ? "" : "（停止しました）"),
    steps: steps.map((s) => s.state === "running" ? { ...s, state: "error", problem: "停止しました" } : s),
  }));
  if (turn.text) {
    messages.push(replyOf(turn, stopped || error ? { stopped: true } : {}));
    saveChat();
  } else {
    messages.length = turnStart();  // nothing was answered: the next message must stand on its own
    if (!app.draft && !app.attached.length) set({ draft: text, attached: files });
  }
  end();
}
