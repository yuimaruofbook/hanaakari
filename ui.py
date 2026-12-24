"""Builds the app's page from the Studio page bundled with fermion-research 0.3.25: Japanese text, theme, composer."""
import json
from importlib.util import find_spec
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent


# ---- Drawings for theme.css ----
def _svg(width, height, body):
    return "data:image/svg+xml," + quote(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}">{body}</svg>')


PETAL = "M0 0C-9-5-13-17-6-27L0-22 6-27C13-17 9-5 0 0Z"  # one cherry petal, its base at 0,0


def _blossom():
    petals = "".join(f'<path d="{PETAL}" transform="rotate({a})" fill="url(#g)" stroke="#e58aa3" stroke-width=".8"/>' for a in range(0, 360, 72))
    stamens = "".join(f'<g transform="rotate({a})"><path d="M0 0V-9" stroke="#c2456a"/><circle cy="-10" r="1.3" fill="#d9a441"/></g>' for a in range(36, 396, 72))
    return _svg(60, 60, '<radialGradient id="g" gradientUnits="userSpaceOnUse" r="28"><stop stop-color="#ee94ad"/>'
                f'<stop offset="1" stop-color="#fde4ea"/></radialGradient><g transform="translate(30 31)">{petals}{stamens}</g>')


def _petals():
    places = [(60, 70, 20, 1.1), (180, 40, 130, .8), (300, 90, 70, 1.3), (420, 50, 200, 1), (505, 120, 20, 1.5), (380, 180, 160, .9),
              (520, 230, 100, 1.1), (250, 170, 250, .7), (455, 300, 300, .8), (535, 370, 45, 1), (350, 270, 15, .6)]
    return _svg(560, 420, "".join(f'<path d="{PETAL}" transform="translate({x} {y}) rotate({a}) scale({k})" fill="#f8c3d0"/>' for x, y, a, k in places))


def _waves():  # seigaiha; each row covers the lower half of the one behind it
    scales = "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#fbdde4" stroke="#d9849c" stroke-width="1.2"/>'
                     for y in (12, 24, 36) for x in ((0, 48) if y != 24 else (24,)) for r in (23, 16, 9))
    return _svg(48, 24, scales)


THEME = HERE.joinpath("theme.css").read_text("utf-8")
for _name, _drawing in {"BLOSSOM": _blossom(), "PETALS": _petals(), "WAVES": _waves()}.items():
    THEME = THEME.replace("{{" + _name + "}}", _drawing)

PATCHES = [
    # --- Japanese text ---
    ('<html lang="en"', '<html lang="ja"'),
    ('<span class="gs-label">Effort</span>', '<span class="gs-label">思考</span>'),
    ('title="Reasoning effort"', 'title="思考の深さ"'),
    ('<option value="none">Off</option>', '<option value="none">なし</option>'),
    ('<option value="low">Low</option>', '<option value="low">低</option>'),
    ('<option value="medium" selected>Medium</option>', '<option value="medium" selected>中</option>'),
    ('<option value="high">High</option>', '<option value="high">高</option>'),
    ('<option value="xhigh">Extra high</option>', '<option value="xhigh">最高</option>'),
    ('Inference settings', '推論設定'),
    ('Inference Settings', '推論設定'),
    ('>Temperature</label>', '>温度</label>'),
    ('Sampling randomness', '回答のランダムさ'),
    ('KV cache memory', 'KVキャッシュ'),
    ('Prefix disk cache</span>', 'プレフィックスキャッシュ</span>'),
    ('Inactive', 'なし'),
    ('title="Copy local Agent CLI and OpenAI API setup">Connect API<', 'title="他のアプリから使うための設定">API接続<'),
    ('        New Chat\n', '        新規チャット\n'),
    ('Switch to dark mode', 'ダークモードに切り替え'),
    ('Switch to light mode', 'ライトモードに切り替え'),
    ('Connecting...', '休止中'),
    ('ramText.textContent = "Offline"', 'awake = false; ramText.textContent = waking ? "読み込み中…" : "休止中"'),
    ('title="Memory in use"', 'title="使用中のGPUメモリ"'),
    ('GPU memory in use on ${d.gpu_name}', '使用中のGPUメモリ（${d.gpu_name}、他のソフトの分も含む）'),
    ('26.4B reasoning model running locally on ${d.gpu_name}', '${d.gpu_name} で動作中'),
    ('26.4B reasoning model running locally in 4.80 GB<', 'このPCだけで動くAIです。入力を始めるとモデルを読み込みます。<'),
    ('Compressed KV cache and context fill', 'コンテキストの使用量'),
    ('Context window usage', 'コンテキストの使用量'),
    ('Last decode throughput', '直近の生成速度'),
    ('Context: ', 'コンテキスト: '),
    ('placeholder="Message {{MODEL_NAME}}..."', 'placeholder="メッセージを送る"'),
    ('Enter to send · Shift+Enter for newline', 'Enterで送信 · Shift+Enterで改行'),
    ('<h2>{{MODEL_NAME}}</h2>', '<h2>花明かり</h2>'),
    # The model licence asks for this line in the interface.
    ('{{ORG_NAME}} Local API', 'Powered by Neutrino, Fermion Research · ローカルAPI'),
    ('"Stop generating" : "Send message"', '"生成を停止" : "メッセージを送信"'),
    ('"Stop generating" : "Send"', '"生成を停止" : "送信"'),
    ('title="Send" aria-label="Send message"', 'title="送信" aria-label="メッセージを送信"'),
    ('Thinking...', '思考中…'),
    ('>Copy</button>', '>コピー</button>'),
    ('"Copied"', '"コピーしました"'),
    ('btn.textContent = "Copy"', 'btn.textContent = "コピー"'),
    ('Connect {{BRAND_NAME}} API', '他のアプリから接続'),
    ('Local OpenAI-compatible server and autonomous CLI by {{ORG_NAME}}.',
     'OpenAI互換のローカルAPIです。モデルの読み込み中だけ使えます。'),
    ('OpenAI-Compatible Endpoint', '接続先'),
    ('id="closeModalBtn" type="button" aria-label="Close"', 'id="closeModalBtn" type="button" aria-label="閉じる"'),
    ('data-prompt="Write a clean, well-typed Python implementation of an LRU cache using a doubly linked list + dict with O(1) get/put and brief unit tests."',
     'data-prompt="フォルダ内の画像を撮影日ごとのフォルダに整理するPythonスクリプトを書いてください。"'),
    ('O(1) LRU Cache', 'コードを書く'),
    ('Typed Python doubly linked list + dict with unit tests', '画像を日付別に整理するPythonスクリプト'),
    ('data-prompt="Solve step by step: Prove there are infinitely many prime numbers congruent to 3 (mod 4), and verify whether 391 is prime."',
     'data-prompt="素数が無限に存在することを、順を追って証明してください。"'),
    ('Number Theory Proof', '数学の証明'),
    ('Prove infinitely many primes congruent to 3 (mod 4) and factor 391', '素数が無限にあることを順を追って証明'),
    ('data-prompt="Design a rigorous architecture review checklist for evaluating long-context KV cache compression on needle-in-a-haystack, multi-turn coding, and tool-use workloads in 6 crisp bullets."',
     'data-prompt="打ち合わせの日程変更をお願いする、丁寧なビジネスメールを書いてください。"'),
    ('Long-Context Evaluation', '文章を書く'),
    ('Architecture checklist for 131K KV compression and multi-turn recall', '日程変更をお願いする丁寧なメール'),
    ('data-prompt="Draft a concrete 5-step autonomous agent execution plan to audit a local Python repository, add pytest coverage for edge cases, run the test suite, and summarize findings."',
     'data-prompt="量子コンピュータの仕組みを、中学生にもわかるように説明してください。"'),
    ('Repository Audit Plan', 'わかりやすく説明'),
    ('5-step local agent plan to add edge-case pytest coverage and verify', '量子コンピュータを中学生向けに'),
    # --- behaviour ---
    # The highlighter re-highlighted its own markup, and "$" in code was taken as a replacement pattern.
    ("""'<span class="tok-num">$1</span>'""", """(m) => stash(`<span class="tok-num">${m}</span>`)"""),
    ('s.replace(`@@HL_${i}@@`, html)', 's.replace(`@@HL_${i}@@`, () => html)'),
    ('finalHtml.replace(`@@CODEBLOCK_${i}@@`, b)', 'finalHtml.replace(`@@CODEBLOCK_${i}@@`, () => b)'),
    # A late first status must not overwrite what the user picked while the model was not loaded.
    ('let settingsInitialised = false;', 'let settingsInitialised = true;'),
    ('statusDot.classList.remove("offline");', 'statusDot.classList.remove("offline"); awake = true;'),
    # The Enter that confirms a Japanese IME conversion must not send.
    ('if (e.key === "Enter" && !e.shiftKey) {',
     'if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {'),
    ('  if (generating && abortCtrl) abortCtrl.abort();\n  messages = [];',
     '  await stopGenerating();\n  chatId = null; allowAll = false; markCurrent();\n  messages = [];'),
    ('let messages = [];\n', 'let messages = [];\nlet awake = false, waking = 0, chatId = null;\n'),
    ('</style>', THEME + "</style>"),
    # The composer: attached files, then the text, then a bar with files, folder, context size and the send button.
    ('      <textarea id="input"', '      <div id="chips" aria-live="polite"></div>\n      <textarea id="input"'),
    ('      <button class="send-btn"', """      <div class="composer-bar">
        <input type="file" id="fileInput" multiple hidden>
        <button class="chip-btn" id="fileBtn" type="button" title="テキストファイルを添付（ドラッグ＆ドロップもできます）">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>ファイル</button>
        <button class="chip-btn" id="folderBtn" type="button">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg><span id="folderName">フォルダを選ぶ</span></button>
        <button class="chip-btn" id="folderClear" type="button" title="フォルダの使用をやめる" aria-label="フォルダの使用をやめる" hidden>×</button>
        <button class="chip-btn" id="ctxBtn" type="button" popovertarget="ctxPop">文脈 <span id="ctxName"></span></button>
        <div id="ctxPop" popover>
          <div class="ctx-head"><label for="ctxSlider">文脈の長さ</label><output id="ctxValue" for="ctxSlider"></output></div>
          <input type="range" id="ctxSlider" min="0" step="1">
          <div class="ctx-ticks" id="ctxTicks" aria-hidden="true"></div>
          <p id="ctxHelp"></p>
          <div class="ctx-meter"><span id="ctxFill"></span></div>
          <p id="ctxUse"></p>
          <button class="btn" id="releaseBtn" type="button" title="モデルを終了します。次の送信で読み込み直します">GPUメモリを今すぐ空ける</button>
        </div>
        <span class="grow"></span>
      <button class="send-btn\""""),
    ('      </button>\n    </div>\n    <div class="foot-note">', '      </button>\n      </div>\n    </div>\n    <div class="foot-note">'),
    ('      <button class="btn ghost" id="connectBtn"',
     '      <label class="btn ghost" title="Web検索とページの閲覧を許可する"><input type="checkbox" id="webToggle">Web</label>\n'
     '      <button class="btn ghost" id="diagnoseBtn" type="button" title="直前の回答を AGENTS.md の指示に照らして診断する">診断</button>\n'
     '      <button class="btn ghost" id="connectBtn"'),
    ('<div class="ghost-select" title="Speculative decoding mode">',
     '<div class="ghost-select" title="回答を見直す回数。2以上では、間違いのある箇所だけを直します"><span class="gs-label">ループ</span>'
     '<select id="loopSelect" aria-label="ループ回数"><option>1</option><option>2</option><option>3</option><option>4</option></select></div>\n'
     '      <div class="ghost-select" title="Speculative decoding mode">'),
    ('<div class="app">', '<nav id="history" aria-label="会話履歴"><h2>会話履歴</h2><div id="chatList"></div></nav>\n<div class="app">'),
]


def render(port, sizes, loading_text):
    source = Path(find_spec("fermion").origin).parent / "_neutrino2" / "ui" / "studio.html"
    page = source.read_text("utf-8")
    for old, new in PATCHES:
        if old not in page:
            raise RuntimeError(f"fermion-research changed its Studio page, ui.py needs an update: {old[:60]!r}")
        page = page.replace(old, new)
    head, found, _ = page.partition("async function sendMessage() {")
    if not found:
        raise RuntimeError("fermion-research changed its Studio page, app.js needs an update")
    page = head + HERE.joinpath("app.js").read_text("utf-8") + "</script>\n</body>\n</html>\n"
    for name, value in {
        "BRAND_NAME": "花明かり", "BRAND_SHORT": "花明かり", "BRAND_MONOGRAM": "花", "MODEL_NAME": "Neutrino-2",
        "MODEL_ID": "neutrino-2", "ORG_NAME": "Fermion Research", "CLI_NAME": "fermion",
        "LOCAL_API_KEY": "fermion-local", "PORT": str(port), "LOADING": loading_text, "SIZES": json.dumps(sizes),
    }.items():
        page = page.replace("{{" + name + "}}", value)
    return page
