// Runs inside the page of the real window, with a small stand-in for the model. See window.rs.
(async () => {
  const script = [], seen = [];  // the replies still to give, and the conversations that were sent
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const say = (text, finish = "stop") => [[{ reasoning_content: "考え中" }, { content: text }], finish];
  let calls = 0;
  const call = (name, args = {}) => [[{ tool_text: `{"name":"${name}","args":` },
    { tool_calls: [{ id: `c${++calls}`, function: { name, arguments: JSON.stringify(args) } }] }], "tool_calls"];

  /* Gives the replies of `script`, in the format of the real server. */
  window.fetch = async (url, { body, signal } = {}) => {
    if (url.endsWith("/api/status")) return Response.json({ gpu_name: "test", gpu_memory_used_gb: 1 });
    const request = JSON.parse(body), [deltas, finish] = script.shift();
    seen.push(request.messages);
    if (!request.stream) return Response.json({ choices: [{ message: { content: deltas.map((d) => d.content || "").join("") }, finish_reason: finish }] });
    const events = [...deltas.map((delta) => ({ choices: [{ delta }] })),
      finish === "error" ? { error: { message: "kaputt" } } : { choices: [{ delta: {}, finish_reason: finish }] }];
    return new Response(new ReadableStream({
      async start(stream) {
        signal.addEventListener("abort", () => stream.error(new DOMException("aborted", "AbortError")));
        for (const event of events) {
          if (finish === "hang" && !event.choices[0].delta.content && event.choices[0].finish_reason) return;  // never ends by itself
          stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
          await sleep(5);
        }
        stream.close();
      },
    }));
  };

  const all = (selector) => [...document.querySelectorAll(selector)];
  async function until(what, test) {
    for (const end = Date.now() + 15000; Date.now() < end; await sleep(20)) {
      const value = await test();
      if (value) return value;
    }
    throw new Error(`never happened: ${what}`);
  }
  function same(is, should) {
    const [a, b] = [is, should].map((v) => JSON.stringify(v));
    if (a !== b) throw new Error(`${a} instead of ${b}`);
  }

  async function run() {
    await until("the start screen", () => window.hana && all(".starter").length === 4);
    const { api, app, setting, stop, openChat, useFolder } = hana;
    const read = (file) => api.run_tool("read_file", { file });
    const answer = () => all(".answer").at(-1).innerText.trim();
    const button = (text) => all("button").find((b) => b.innerText.trim() === text);
    const send = () => document.querySelector(".astryx-chat-send-button");
    api.wake = async () => null;
    await useFolder(window.WORK);
    await until("the folder's name", () => document.getElementById("folderBtn").innerText.trim() === "作業");

    // Reusable prompt slash-command menu.
    await until("the loaded prompts", () => app.prompts.length === 1);
    document.querySelector("[contenteditable=true]").focus();
    document.execCommand("insertText", false, "/");
    const promptOption = await until("the slash command option", () => all("[role=option]").find((el) => el.innerText.includes("/greet")));
    promptOption.click();
    await until("the inserted prompt", () => app.draft === "こんにちは {{名前}}!" && !document.querySelector("[role=listbox]"));
    script.push(say("こんにちは！"));
    document.execCommand("insertText", false, "花子");
    await until("the filled prompt", () => app.draft === "こんにちは 花子!");
    send().click();
    await until("the empty field", () => app.draft === "");
    await finished();


    /* Typed and sent like a user does: the field must take it and be empty afterwards. */
    async function request(text, ...replies) {
      script.splice(0, Infinity, ...replies);
      seen.length = 0;
      document.querySelector("[contenteditable=true]").focus();
      document.execCommand("insertText", false, text);
      await until("the typed text", () => app.draft === text && !send().disabled);
      send().click();
      await until("the empty field", () => app.draft === "");
    }
    async function finished() {
      await until("the end of the work", () => !app.generating);
      same(script.length, 0);
      await until("the end of the status line", () => !all(".status-line").length);
    }

    // Asking first. The model forgets the file name of a long text, and only has to add it. The final check finds nothing.
    setting("mode", "ask");
    await request("ファイルを作って", call("write_file", { text: "桜\n" }), call("write_file", { file: "春.txt" }), say("結果は **できました**"), say("DONE"));
    same((await until("the question", () => document.querySelector(".approval-title"))).textContent, "新規作成: 春.txt");
    same(await read("春.txt"), "Error: 春.txt does not exist");  // nothing happens before the user agrees
    button("許可する").click();
    await finished();
    same(await read("春.txt"), "桜");
    same(all(".answer strong").at(-1).textContent, "できました");
    same(app.messages.map((m) => m.role).join(), "user,assistant,tool,assistant,tool,assistant");
    await until("the saved chat", () => all(".chat-row").length === 1);
    same((await api.list_chats())[0].title, "ファイルを作って");

    // Automatic mode: no questions; it goes on after a broken call, an empty reply, an error and unfinished work.
    setting("mode", "auto");
    const broken = [[{ tool_text: '{"name":"write_file"' }, { content: '{"name":"write_file"' }], "length"];
    await request("直して", call("edit_file", { file: "春.txt", find: "桜", replace: "梅" }), broken, say(""), say("", "error"), say("直しました"),
      call("write_file", { file: "夏.js", text: "let a = ;" }), call("write_file", { file: "夏.js", text: "let a = 1;" }), say("全部できました"), say("DONE"));
    await finished();
    same([await read("春.txt"), await read("夏.js"), answer()], ["梅", "let a = 1;", "全部できました"]);
    same(app.messages.filter((m) => m.name === "write_file").at(-2).content.includes("syntax error"), true);
    same([!!app.messages.at(-1).auto, all(".approval").length], [false, 0]);

    // The check looks again, changes nothing and says DONE: the answer stays. Without an answer it is asked for one.
    await request("見て", call("read_file", { file: "春.txt" }), say("梅と書いてあります"), call("read_file", { file: "春.txt" }), say("DONE"));
    await finished();
    same(answer(), "梅と書いてあります");
    await api.run_tool("write_file", { file: "error.txt", text: "about a syntax error" });
    await request("読んで", call("read_file", { file: "error.txt" }), say("読みました"), say("DONE"));
    await finished();
    same(app.turns.at(-1).steps.map((s) => s.state), ["complete"]);  // the words are in the file, nothing went wrong
    await request("消して", call("delete_file", { file: "夏.js" }), say("DONE"), say("消しました"), say("DONE"));
    await finished();
    same([answer(), await read("夏.js")], ["消しました", "Error: 夏.js does not exist"]);

    // An answer that was cut off is continued and kept in one piece.
    await request("長い話をして", say("むかし", "length"), say("むかし"));
    await finished();
    same([answer(), app.messages.at(-1).content, app.messages.at(-2).role], ["むかしむかし", "むかしむかし", "user"]);

    // Stopped in the middle: what was done stays in the conversation.
    await request("調べて", call("list_files"), [[{ content: "" }], "hang"]);
    await until("the tool's result", () => app.messages.at(-1).role === "tool");
    await sleep(100);
    send().click();  // now it is the stop button
    await until("the stop", () => !app.generating);
    same([app.messages.at(-1).content.includes("続けて"), app.messages.at(-2).role], [true, "tool"]);
    await request("続けて", call("read_file", { file: "春.txt" }), say("梅でした"), say("DONE"));
    await finished();
    same(seen.at(-1).at(-1).content.includes("調べて\n\n続けて"), true);  // the check knows what is being continued

    // A long conversation is replaced by a summary, except for the new request. The chat still shows everything.
    app.messages.push({ role: "user", content: "あ".repeat(20000) }, { role: "assistant", content: "い".repeat(25000) });
    const count = app.messages.length;
    await request("続けて", say("要約です"), say("はい"));
    await finished();
    same([answer(), app.messages.length], ["はい", count + 3]);
    same(seen.at(-1).map((m) => m.role), ["system", "user", "user"]);
    same([seen.at(-1)[1].content.includes("要約です"), seen.at(-1)[2].content], [true, "続けて"]);
    same(seen.flat().some((m) => "auto" in m), false);
    await stop();
    await openChat(app.chatId);
    await until("the remark about the summary", () => all(".note").some((n) => n.textContent.includes("要約しました")));

    // What the model writes cannot reach the network, not even through an image.
    await request("絵を見せて", say("![桜](https://example.com/a.png) <img src=x>"));
    await finished();
    same([all(".answer img").length, answer().includes("画像: 桜")], [0, true]);

    // A growing answer is drawn in two parts, but never cut inside of code. Finished, it is one.
    await request("コードを見せて", [[{ content: "はじめに\n\n次に\n\n```js\nlet a;\n\nlet b;\n" }], "hang"]);
    const parts = () => all(".answer").at(-1).children;
    await until("the two parts", () => app.generating && parts().length === 2);
    same([parts()[0].innerText.trim(), parts()[1].innerText.includes("let a;") && parts()[1].innerText.includes("let b;")], ["はじめに\n次に", true]);
    send().click();
    await until("one part", () => !app.generating && parts().length === 1);

    // A long conversation shows its newest requests first.
    await api.save_chat("many", Array.from({ length: 12 }, (_, i) => [{ role: "user", content: `質問${i}` }, { role: "assistant", content: `答え${i}` }]).flat());
    await openChat("many");
    await until("the ten newest", () => all(".answer").length === 10 && all(".answer")[0].innerText.trim() === "答え2");
    document.querySelector(".earlier").click();
    await until("all of them", () => all(".answer").length === 12 && !document.querySelector(".earlier"));

    document.getElementById("ctxBtn").click();
    await until("the context settings inside the window", () => {
      const box = document.querySelector("[role=slider]")?.closest("[popover]")?.getBoundingClientRect();
      return box && box.width > 200 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    });
    if (window.WINDOWS) {  // the model is unloaded sooner while the window is minimized
      for (const minimized of [true, false]) {
        await api.test_minimize(minimized);
        await until(`minimized: ${minimized}`, async () => await api.test_minimized() === minimized);
      }
    }
  }
  let problem = "";
  try { await run(); } catch (err) { problem = `${err.message}\n${err.stack}\nshown: ${document.body?.innerText.slice(-600)}`; }
  window.ipc.postMessage(JSON.stringify([0, "test_done", [problem]]));
})();
