/* Replaces the Studio page's sendMessage and startup code; runs in the same script, so it shares its variables. */
const LOADING_TEXT = "{{LOADING}}";
const MAX_LOOKUPS = 5;       // web rounds per question; the model otherwise keeps searching
const MAX_ROUNDS = 30;       // rounds with file work
const SLOW_TOKENS = 15000;   // from here on, reading takes long enough to say so
const SIZES = {{SIZES}};     // see app.py
const AUTOMATIC = ["16K", "32K", "64K", "131K"];  // "automatic" takes the smallest that fits; each step up is a reload
const LARGE = AUTOMATIC.at(-1);
const REPLY_TOKENS = { none: 3000, low: 5000, medium: 7000, high: 15000, xhigh: 16384 };  // thinking and answer
const FILE_CHANGES = ["edit_file", "write_file", "move_file", "delete_file"];
const FILE_TOOLS = ["list_files", "search_files", "read_file", ...FILE_CHANGES];
const ATTACHED = /<attached_file name="([^"]*)">\n[\s\S]*?\n<\/attached_file>\s*/g;
const DECLINED = "The user declined this. Do not try it again; ask what to do instead.";
const api = new Promise((r) => {
  if (window.pywebview && window.pywebview.api) r(window.pywebview.api);
  else window.addEventListener("pywebviewready", () => r(window.pywebview.api), { once: true });
});

/* ---- Model loading: on the first keystroke, or at the latest when a message is sent ---- */
let wakeFailed = false, loadedSize = null;
async function wake(size = sizeFor(0)) {
  waking++;
  if (!awake) ramText.textContent = "読み込み中…";
  try {
    const err = await (await api).wake(size);
    wakeFailed = !!err;
    loadedSize = size;
    awake = !err;
    if (err) throw new Error(err);
  } finally {
    waking--;
    if (!waking) refreshStatus();
  }
}
inputEl.addEventListener("input", () => { if (!awake && !waking && !wakeFailed) wake().catch(() => {}); });

/* Upper estimate: about 1 token per Japanese character and 0.25 to 0.5 per ASCII character. */
function tokensIn(text) { return text.length - (text.match(/[\x00-\x7f]/g) || []).length / 2; }
function tokensOf(msgs) {
  return msgs.reduce((n, m) => n + tokensIn(m.content) + tokensIn(m.reasoning_content || "")
    + (m.tool_calls ? tokensIn(JSON.stringify(m.tool_calls)) : 0), 0);
}

/* ---- Context size: 0 on the slider is automatic, the others are the sizes in SIZES ---- */
const ctxSlider = document.getElementById("ctxSlider"), sizeNames = Object.keys(SIZES);
/* What a conversation may take up; the rest is room for thinking and the reply. */
const budgetOf = (size) => Math.max(SIZES[size].tokens / 2, SIZES[size].tokens - REPLY_TOKENS[effortSelect.value]);
const fixedSize = () => sizeNames[ctxSlider.value - 1];  // undefined when automatic
function sizeFor(tokens) {
  if (fixedSize()) return fixedSize();
  if (awake && loadedSize && budgetOf(loadedSize) >= tokens) return loadedSize;  // a change would cost a reload
  // Files and web pages soon need more than the smallest sizes.
  const sizes = AUTOMATIC.slice(localStorage.getItem("folder") ? 2 : webToggle.checked ? 1 : 0);
  return sizes.find((s) => budgetOf(s) >= tokens) || LARGE;
}
const memory = (size, before, after) => SIZES[size].gpu ? `${before}約${SIZES[size].gpu}GB${after}` : "";
function showSize() {
  const size = fixedSize(), limit = SIZES[size || LARGE].tokens;
  const used = Math.round(tokensOf(messages) + attached.reduce((n, f) => n + tokensIn(f.text), 0) + tokensIn(inputEl.value));
  document.getElementById("ctxName").textContent = size || "自動";
  document.getElementById("ctxValue").textContent = size ? `${SIZES[size].tokens.toLocaleString()} トークン` : "自動（おすすめ）";
  ctxSlider.setAttribute("aria-valuetext", size || "自動");
  document.getElementById("ctxHelp").textContent = (size
    ? `${memory(size, "GPUメモリ ", "。")}${SIZES[size].peak ? `長い文章を読む間は最大約${SIZES[size].peak}GB。` : ""}日本語でおよそ${Math.round(budgetOf(size) / 10000)}万文字まで扱えます。`
    : `会話の長さに合わせて、${AUTOMATIC[0]}${memory(AUTOMATIC[0], "（", "）")}から${LARGE}${memory(LARGE, "（", "）")}まで自動で広げます。`)
    + (awake && size && size !== loadedSize ? " 次の送信で読み込み直します（約30秒）。" : "");
  document.getElementById("releaseBtn").disabled = !awake || generating;
  document.getElementById("ctxFill").style.width = `${Math.min(100, 100 * used / limit)}%`;
  document.getElementById("ctxUse").textContent = `この会話: 約${used.toLocaleString()} / ${limit.toLocaleString()} トークン`;
}

function orAbort(promise, signal) {
  return Promise.race([promise, new Promise((_, no) => {
    const stop = () => no(new DOMException("aborted", "AbortError"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  })]);
}

const netFetch = window.fetch.bind(window);
window.fetch = (path, opts) => netFetch("http://127.0.0.1:{{PORT}}" + path, opts);

async function complete(body, signal) {
  await orAbort(wake(sizeFor(tokensOf(body.messages))), signal);
  const resp = await fetch("/v1/chat/completions", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL_ID, top_p: 0.95, ...body }),
  });
  if (resp.ok) return resp;
  const error = await errorText(resp);
  throw new Error(/exceeds active context window/.test(error)
    ? `文脈の長さ（${loadedSize}）を超えました。入力欄の「文脈」で長さを上げるか、新規チャットで始めてください。` : error);
}

/* ---- Attached files ---- */
let attached = [];  // {name, text}
const chipsEl = document.getElementById("chips"), fileInput = document.getElementById("fileInput");
function showChips(problem) {
  chipsEl.replaceChildren(...attached.map((f) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = `${f.name}（約${Math.ceil(tokensIn(f.text)).toLocaleString()}トークン）`;
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "×"; remove.setAttribute("aria-label", `${f.name} を外す`);
    remove.addEventListener("click", () => { attached = attached.filter((x) => x !== f); showChips(); });
    chip.append(remove);
    return chip;
  }));
  if (problem) {
    const note = document.createElement("span");
    note.className = "chip problem"; note.textContent = problem;
    chipsEl.append(note);
  }
  showSize();
}
async function attach(files) {
  const problems = [];
  for (const file of files) {
    try {
      if (file.size > 2_000_000) throw new Error("2MBを超えています");
      const bytes = await file.arrayBuffer().catch(() => { throw new Error("読み込めません。フォルダは「フォルダを選ぶ」から指定してください"); });
      if (new Uint8Array(bytes).includes(0)) throw new Error("テキスト形式ではありません（PDF・Word・画像は読めません）");
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch (e) {
        try { text = new TextDecoder("shift_jis", { fatal: true }).decode(bytes); }
        catch (e2) { throw new Error("テキスト形式ではありません（PDF・Word・画像は読めません）"); }
      }
      attached.push({ name: file.name, text });
    } catch (e) { problems.push(`${file.name}: ${e.message}`); }
  }
  showChips(problems.join(" / "));
  if (attached.length && !awake && !waking && !wakeFailed) wake().catch(() => {});
}
document.getElementById("fileBtn").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => { attach([...fileInput.files]); fileInput.value = ""; });
const composerEl = document.querySelector(".composer-wrap");
document.addEventListener("dragover", (e) => { e.preventDefault(); composerEl.classList.add("drop"); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) composerEl.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  composerEl.classList.remove("drop");
  if (e.dataTransfer.files.length) attach([...e.dataTransfer.files]);
});

/* Attached text is part of the message; the bubble shows only the file names. */
function showUserMessage(content) {
  const names = [...content.matchAll(ATTACHED)].map((m) => m[1]);
  appendUserBubble(content.replace(ATTACHED, ""));
  const bubble = chatEl.lastElementChild.querySelector(".bubble");
  if (!bubble.textContent) bubble.remove();
  for (const name of names.reverse()) {  // each goes in front of the previous one
    const chip = document.createElement("span");
    chip.className = "chip"; chip.textContent = name;
    chatEl.lastElementChild.prepend(chip);
  }
}

/* ---- Working folder ---- */
const folderBtn = document.getElementById("folderBtn"), folderClear = document.getElementById("folderClear");
let allowAll = false;  // "allow for this chat"
function showFolder(path) {
  allowAll = false;
  localStorage.setItem("folder", path);
  document.getElementById("folderName").textContent = path ? path.split(/[\\/]/).filter(Boolean).pop() : "フォルダを選ぶ";
  folderBtn.title = path || "モデルが読み書きできるフォルダを選ぶ。変更のたびに確認します";
  folderBtn.classList.toggle("on", !!path);
  folderClear.hidden = !path;
}
folderBtn.addEventListener("click", async () => {
  if (generating) return;
  const path = await (await api).pick_folder();
  if (path) showFolder(path);
});
folderClear.addEventListener("click", async () => {
  if (!generating) showFolder(await (await api).set_folder(""));
});

/* ---- Chat ---- */
const webToggle = document.getElementById("webToggle");
webToggle.checked = localStorage.getItem("web") !== "off";
webToggle.addEventListener("change", () => localStorage.setItem("web", webToggle.checked ? "on" : "off"));

effortSelect.value = localStorage.getItem("effort") || "medium";
effortSelect.addEventListener("change", () => localStorage.setItem("effort", effortSelect.value));
const loopSelect = document.getElementById("loopSelect");
loopSelect.value = localStorage.getItem("loops") || "1";
loopSelect.addEventListener("change", () => localStorage.setItem("loops", loopSelect.value));

function addNote(ui, text) {
  const el = document.createElement("div");
  el.className = "step";
  el.textContent = text;
  ui.root.querySelector(".asst-body").insertBefore(el, ui.answerEl);
  return el;
}
function stepText(call, result = "") {
  const a = parseArgs(call), name = call.function.name;
  const what = { web_search: `検索: ${a.query}`, open_page: `閲覧: ${a.url}`, list_files: `一覧: ${a.pattern || "すべてのファイル"}`,
    search_files: `ファイル内検索: ${a.text}`, read_file: `読み取り: ${a.path}`, edit_file: `編集: ${a.path}`,
    write_file: `書き込み: ${a.path}`, move_file: `移動: ${a.path} → ${a.new_path}`, delete_file: `削除: ${a.path}` }[name] || name;
  // The model sometimes forgets an argument.
  return what.replace(/(: | → )undefined/g, "") + (result === DECLINED ? "（許可しませんでした）" : result.startsWith("Error") ? "（できませんでした）" : "");
}

/* Shows a card and waits for the user's answer: "yes", "all" or "no". */
async function ask(ui, title, diff, canAllowAll, signal) {
  const card = document.createElement("div");
  card.className = "approval";
  card.setAttribute("role", "group"); card.setAttribute("aria-label", title);
  const head = document.createElement("div");
  head.className = "approval-title"; head.textContent = title;
  card.append(head);
  if (diff) {
    const pre = document.createElement("pre");
    for (const line of diff.split("\n")) {
      const row = document.createElement("span");
      row.className = { "+": "add", "-": "del", "@": "at" }[line[0]] || "";
      row.textContent = line + "\n";
      pre.append(row);
    }
    card.append(pre);
  }
  const bar = document.createElement("div");
  bar.className = "approval-bar";
  card.append(bar);
  const answer = new Promise((r) => {
    for (const [value, label] of [["yes", "許可する"], ...(canAllowAll ? [["all", "この会話ではすべて許可"]] : []), ["no", "許可しない"]]) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label; b.className = value === "yes" ? "btn primary" : "btn";
      b.addEventListener("click", () => r(value));
      bar.append(b);
    }
  });
  ui.root.querySelector(".asst-body").insertBefore(card, ui.answerEl);
  ui.answerEl.textContent = "";
  scrollToBottom();
  try { return await orAbort(answer, signal); } finally { card.remove(); }
}

/* After private text entered the chat, a page could trick the model into sending it out inside a URL. An address that
   already appears word for word in a message or a result carries nothing new; any other one needs the user's consent. */
function mayLeak(url) {
  return messages.some((m) => FILE_TOOLS.includes(m.name) || (m.role === "user" && m.content.includes("<attached_file ")))
    && !messages.some((m) => (m.role === "user" || m.name === "web_search" || m.name === "open_page") && m.content.includes(url));
}

async function runTool(ui, call, signal) {
  const name = call.function.name, args = parseArgs(call), py = await api;
  if (FILE_CHANGES.includes(name)) {
    const plan = await py.preview_change(name, args);
    if (plan.error) return plan.error;
    if (!allowAll || name === "delete_file") {
      const answer = await ask(ui, plan.title, plan.diff, name !== "delete_file", signal);
      if (answer === "no") return DECLINED;
      if (answer === "all") allowAll = true;
    }
  } else if (name === "open_page" && mayLeak(String(args.url))) {
    if (await ask(ui, "このページを開きますか？（ファイルの内容が送られないか、URLを確認してください）", String(args.url), false, signal) === "no") return DECLINED;
  }
  return orAbort(py.run_tool(name, args), signal);
}
function parseArgs(call) {
  const a = call.function.arguments;
  if (typeof a !== "string") return a || {};
  try { return JSON.parse(a) || {}; } catch (e) { return {}; }
}

/* Streams one model reply into the bubble; `turn` collects what was received even if it is aborted. */
async function streamReply(body, ui, turn, signal) {
  const size = tokensOf(body.messages);
  if (awake && sizeFor(size) !== loadedSize) ui.answerEl.textContent = "文脈の長さを変えて読み込み直しています（約30秒）…";
  const resp = await complete({ ...body, stream: true }, signal);
  if (size > SLOW_TOKENS) ui.answerEl.textContent = "長い文章を読んでいます。初回は1〜2分かかることがあります…";
  else ui.answerEl.innerHTML = '<span class="cursor"></span>';
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "", lastPaint = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
      let obj;
      try { obj = JSON.parse(line.slice(5)); } catch (e) { continue; }
      if (obj.error) throw new Error(obj.error.message || String(obj.error));
      if (obj.fermion_stats) turn.stats = obj.fermion_stats;
      const delta = obj.choices?.[0]?.delta;
      if (!delta) continue;
      turn.think += delta.reasoning_content || "";
      turn.text += delta.content || "";
      for (const c of delta.tool_calls || []) turn.calls.push({ id: c.id, type: "function", function: c.function });
    }
    // Rendering the whole answer for every token is wasteful; 10 times a second is enough.
    if (performance.now() - lastPaint < 100) continue;
    lastPaint = performance.now();
    if (turn.think) {
      ui.thinkBox.style.display = "block";
      ui.thinkContent.textContent = turn.think;
      ui.thinkContent.scrollTop = ui.thinkContent.scrollHeight;
    }
    if (turn.think || turn.text) ui.answerEl.innerHTML = renderMarkdown(turn.text) + '<span class="cursor"></span>';
    scrollToBottom();
  }
}

function finishThinking(ui, text) {
  if (!text) return;
  ui.thinkBox.style.display = "block"; ui.thinkBox.open = false;
  ui.thinkPulse.style.display = "none"; ui.thinkLabel.textContent = "思考の内容";
  ui.thinkContent.textContent = text;
}

/* Unchanged history is read from the cache at once, so old tool results are shortened only when space runs out. */
function fitContext(overhead) {
  const budget = budgetOf(fixedSize() || LARGE);
  let total = overhead + tokensOf(messages);
  return messages.map((m, i) => {
    if (total <= budget || m.role !== "tool" || m.content.length <= 500 || i >= messages.length - 2) return m;
    const short = { ...m, content: m.content.slice(0, 500) + "\n[Shortened. Run the tool again if you need the rest.]" };
    total -= tokensOf([m]) - tokensOf([short]);
    return short;
  });
}

/* Loops 2..k over the finished answer (see loops.py). Each loop sees only the latest answer, not earlier loops, so the
   context does not grow with k. A failed or stopped loop keeps the answer so far. */
async function refine(ui, state, request, base, signal) {
  const k = Number(loopSelect.value), py = await api, size = tokensOf(base.messages);
  // Without thinking the model copies its answer instead of checking it. But another effort changes the start of the
  // prompt, so a long text would be read again: there it stays as it is.
  const effort = base.reasoning_effort === "none" && size <= SLOW_TOKENS ? "low" : base.reasoning_effort;
  for (let i = 2; i <= k; i++) {
    const note = addNote(ui, `ループ ${i}/${k}: 見直し中…`);
    try {
      const resp = await complete({ ...base, messages: [...base.messages, { role: "assistant", content: state },
        { role: "user", content: await py.loop_condition(request, i, k) }],
        reasoning_effort: effort }, signal);
      const reply = (await resp.json()).choices[0].message.content || "";
      const [next, applied] = await py.loop_update(state, reply, i, k);
      note.textContent = `ループ ${i}/${k}: ` + (applied ? `${applied}か所を修正` : "修正なし（確定）");
      if (!applied) break;
      state = next;
      ui.answerEl.innerHTML = renderMarkdown(state);
    } catch (err) {
      note.textContent = `ループ ${i}/${k}: ` + (err.name === "AbortError" ? "停止しました" : `見直せませんでした (${err.message || err})`);
      break;
    }
  }
  return state;
}

async function sendMessage() {
  const text = inputEl.value.trim(), files = attached;
  if ((!text && !files.length) || generating) return;
  inputEl.value = "";
  autoResize();
  attached = [];
  showChips();
  const turnStart = messages.length;
  const content = files.map((f) => `<attached_file name="${f.name}">\n${f.text}\n</attached_file>\n\n`).join("") + text;
  messages.push({ role: "user", content });
  showUserMessage(content);
  const ui = createAssistantBubble();
  if (!awake) ui.answerEl.textContent = LOADING_TEXT;
  setGenerating(true);
  abortCtrl = new AbortController();
  const signal = abortCtrl.signal;
  const py = await api;
  const thoughts = [];
  let turn = { think: "", text: "", calls: [], stats: null }, errMsg = "", stopped = false;
  try {
    const ctx = await py.chat_context(webToggle.checked);
    const overhead = tokensIn(ctx.system + JSON.stringify(ctx.tools));
    for (let round = 0, lookups = 0; ; round++) {
      turn = { think: "", text: "", calls: [], stats: null };
      const last = lookups === MAX_LOOKUPS || round === MAX_ROUNDS;
      const base = {
        messages: [{ role: "system", content: ctx.system }, ...fitContext(overhead),
          ...(last ? [{ role: "user", content: "これ以上ツールは使えません。ここまでに分かったこと、できたことだけで、最初の依頼に答えてください。" }] : [])],
        ...(ctx.tools.length ? { tools: ctx.tools, tool_choice: last ? "none" : "auto" } : {}),
        reasoning_effort: effortSelect.value, temperature: parseFloat(tempSelect.value), max_tokens: 16384,
      };
      await streamReply(base, ui, turn, signal);
      if (turn.think) thoughts.push(turn.think);
      if (!turn.calls.length || last) {
        finishThinking(ui, thoughts.join("\n\n"));
        ui.answerEl.innerHTML = renderMarkdown(turn.text);
        if (turn.text) turn.text = await refine(ui, turn.text, text, base, signal);
        break;
      }
      messages.push({ role: "assistant", content: turn.text, tool_calls: turn.calls,
        ...(turn.think ? { reasoning_content: turn.think } : {}) });
      if (!turn.calls.some((c) => FILE_TOOLS.includes(c.function.name))) lookups++;
      for (const call of turn.calls) {
        const step = addNote(ui, stepText(call));
        const content = await runTool(ui, call, signal);
        step.textContent = stepText(call, content);
        messages.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content });
      }
    }
  } catch (err) {
    stopped = err.name === "AbortError";
    if (!stopped) errMsg = err.message || String(err);
    if (turn.think && thoughts.at(-1) !== turn.think) thoughts.push(turn.think);
    if (turn.calls.length) turn.text = "";  // stopped while a tool ran: this text only introduced the call
    if (messages.slice(turnStart).some((m) => FILE_CHANGES.includes(m.name))) {
      // Files were changed: the chat must remember that, so the turn is kept and its unfinished calls are closed.
      const done = new Set(messages.map((m) => m.tool_call_id));
      const open = messages.flatMap((m) => m.tool_calls || []).filter((c) => !done.has(c.id));
      for (const c of open) messages.push({ role: "tool", tool_call_id: c.id, name: c.function.name, content: "Error: stopped before it ran" });
      turn.text = turn.text || "（途中で終わりました。ここまでのファイルの変更は残っています）";
    }
  }
  py.close_browser();
  if (!turn.text && !stopped && !errMsg) errMsg = "回答が得られませんでした。質問を具体的にして、もう一度お試しください。";
  finishThinking(ui, thoughts.join("\n\n"));
  ui.answerEl.innerHTML = renderMarkdown(turn.text) || (errMsg ? "" : '<span style="color:var(--ink-4)">（停止しました）</span>');
  if (errMsg) ui.answerEl.insertAdjacentHTML("beforeend", `<blockquote>エラー: ${escHtml(errMsg)}</blockquote>`);
  if (turn.stats) {
    const s = turn.stats;
    ui.telemetryEl.textContent = `${s.decode_tok_s.toFixed(1)} tok/s · ${s.completion_tokens} tok · 読み取り ${s.prefill_s.toFixed(2)}s`;
    ui.telemetryEl.style.display = "inline-flex";
  }
  if (turn.text) {
    messages.push({ role: "assistant", content: turn.text, ...(turn.think ? { reasoning_content: turn.think } : {}) });
    saveChat();
  } else {
    messages.length = turnStart;  // nothing was answered: the next message must stand on its own
    if (!inputEl.value && !attached.length) { inputEl.value = text; attached = files; autoResize(); showChips(); }
    ui.root.classList.add("stopped");
  }
  endTurn();
  refreshStatus();
  scrollToBottom();
  inputEl.focus();
}

/* ---- Prompt diagnosis: the judge of NousResearch/hermes-agent-self-evolution (evolution/core/fitness.py), report only ---- */
const JUDGE_PROMPT = `Evaluate an agent's response against an expected-behavior rubric.

Score the response on three dimensions (0.0 to 1.0 each):
1. correctness: Did the response correctly address the task?
2. procedure_following: Did it take the approach the rubric expects?
3. conciseness: Was it appropriately concise without omitting important info?

Then give specific, actionable feedback: what the response got wrong or missed relative to the rubric, phrased so the agent's instructions could be revised to fix it. Judge the response only against the task and rubric. tool_results is what the agent really looked up before answering: facts found there are verified.

Return only JSON: {"correctness": 0.0, "procedure_following": 0.0, "conciseness": 0.0, "feedback": "..."}. Write feedback in Japanese.`;

async function diagnose() {
  if (generating) return;
  const start = messages.findLastIndex((m) => m.role === "user");
  const answer = messages.at(-1), task = messages[start];
  // Without these the judge calls facts the model looked up unverified.
  const evidence = messages.slice(start).filter((m) => m.role === "tool").map((m) => `[${m.name}] ${m.content.slice(0, 800)}`).join("\n\n");
  if (!answer || !task) { alert("先に会話をしてください。直前の回答を、AGENTS.md の指示に照らして診断します。"); return; }
  const clip = (s) => s.length > 8000 ? s.slice(0, 4000) + "\n[...]\n" + s.slice(-4000) : s;
  const box = document.createElement("div");
  box.className = "diagnosis";
  box.textContent = "診断中…";
  chatEl.appendChild(box);
  scrollToBottom();
  setGenerating(true);
  abortCtrl = new AbortController();
  try {
    const rubric = await (await api).instructions();
    const resp = await complete({
      messages: [{ role: "system", content: JUDGE_PROMPT }, { role: "user", content:
        `<task_input>\n${clip(task.content)}\n</task_input>\n\n<expected_behavior>\n${rubric}\n</expected_behavior>\n\n<tool_results>\n${evidence || "none"}\n</tool_results>\n\n<agent_output>\n${answer.content}\n</agent_output>` }],
      response_format: { type: "json_object" }, reasoning_effort: "low", temperature: 0, max_tokens: 4096,
    }, abortCtrl.signal);
    const r = JSON.parse((await resp.json()).choices[0].message.content);
    const scores = [r.correctness, r.procedure_following, r.conciseness].map(Number);
    if (scores.some((s) => !(s >= 0 && s <= 1))) throw new Error("採点の形式が正しくありません。もう一度お試しください。");
    const [c, p, q] = scores;
    box.textContent = `プロンプト診断　総合 ${(0.5 * c + 0.3 * p + 0.2 * q).toFixed(2)}\n`
      + `正確さ ${c.toFixed(2)} / 指示の順守 ${p.toFixed(2)} / 簡潔さ ${q.toFixed(2)}\n\n${r.feedback}`;
  } catch (e) {
    box.textContent = e.name === "AbortError" ? "診断を停止しました。" : "診断できませんでした: " + (e.message || e);
  }
  endTurn();
  scrollToBottom();
}
document.getElementById("diagnoseBtn").addEventListener("click", diagnose);

/* ---- History ---- */
/* Resolves the moment the running turn has ended, before a new one can start. */
const idleWaiters = [];
function stopGenerating() {
  if (!generating) return Promise.resolve();
  return new Promise((r) => { idleWaiters.push(r); abortCtrl.abort(); });
}
function endTurn() {
  setGenerating(false);
  abortCtrl = null;
  idleWaiters.splice(0).forEach((r) => r());
}
function markCurrent() {
  document.querySelectorAll(".chat-row").forEach((r) => r.classList.toggle("current", r.dataset.id === chatId));
}
async function refreshHistory() {
  const chats = await (await api).list_chats();
  document.getElementById("chatList").replaceChildren(...chats.map((c) => {
    const row = document.createElement("div");
    row.className = "chat-row";
    row.dataset.id = c.id;
    const open = document.createElement("button");
    open.className = "open"; open.type = "button"; open.textContent = open.title = c.title;
    open.addEventListener("click", () => openChat(c.id));
    const del = document.createElement("button");
    del.className = "del"; del.type = "button"; del.textContent = "×"; del.title = "削除";
    del.setAttribute("aria-label", `「${c.title}」を削除`);
    del.addEventListener("click", async () => {
      if (!confirm(`「${c.title}」を削除しますか？元に戻せません。`)) return;
      if (c.id === chatId) await newChat();
      await (await api).delete_chat(c.id);
      refreshHistory();
    });
    row.append(open, del);
    return row;
  }));
  markCurrent();
}
async function saveChat() {
  if (!chatId) chatId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try {
    await (await api).save_chat(chatId, messages);
    await refreshHistory();
  } catch (e) {
    alert("会話を保存できませんでした: " + (e.message || e));
  }
}
async function newChat() {
  await stopGenerating();
  chatId = null; messages = []; allowAll = false; chatEl.replaceChildren(emptyEl); emptyEl.style.display = "flex"; markCurrent(); showSize();
}
async function openChat(id) {
  await stopGenerating();
  const loaded = await (await api).load_chat(id);
  await newChat();
  chatId = id; messages = loaded; markCurrent();
  let ui = null, thoughts = [];
  for (const m of messages) {
    if (m.role === "user") { showUserMessage(m.content); ui = null; thoughts = []; continue; }
    if (m.role !== "assistant") continue;
    ui = ui || createAssistantBubble();
    if (m.reasoning_content) thoughts.push(m.reasoning_content);
    finishThinking(ui, thoughts.join("\n\n"));
    for (const c of m.tool_calls || []) {
      addNote(ui, stepText(c, messages.find((t) => t.tool_call_id === c.id)?.content));
    }
    ui.answerEl.innerHTML = renderMarkdown(m.content);
  }
  scrollToBottom(); inputEl.focus();
}

/* ---- Start ---- */
ctxSlider.max = sizeNames.length;
ctxSlider.value = 1 + sizeNames.indexOf(localStorage.getItem("context"));
ctxSlider.addEventListener("input", () => { localStorage.setItem("context", fixedSize() || ""); showSize(); });
document.getElementById("ctxTicks").replaceChildren(...["自動", ...sizeNames].map((t) => {
  const el = document.createElement("span");
  el.textContent = t;
  return el;
}));
document.getElementById("ctxPop").addEventListener("toggle", showSize);
document.getElementById("releaseBtn").addEventListener("click", async () => {
  if (generating) return;
  await (await api).release();
  await refreshStatus();
  showSize();
});
showSize();

function matchCaption() {
  const css = getComputedStyle(document.documentElement);
  api.then((a) => a.caption(css.getPropertyValue("--caption").trim(), css.getPropertyValue("--ink").trim()));
}
themeToggleBtn.addEventListener("click", matchCaption);
matchCaption();

showFolder(localStorage.getItem("folder") || "");
if (localStorage.getItem("folder")) api.then((a) => a.set_folder(localStorage.getItem("folder"))).then(showFolder);
refreshHistory();
refreshStatus();
setInterval(() => { if (!generating) refreshStatus(); }, 8000);
inputEl.focus();
