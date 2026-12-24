"""Drives the real window on this system, with a small stand-in for the model. Run it with the Python in .venv."""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import webview

import app


class Model(BaseHTTPRequestHandler):
    """Asks for one file change, then answers. Sends the same CORS headers as the real server."""

    def reply(self, content_type, body=b""):
        self.send_response(200)
        for name in ("Origin", "Methods", "Headers"):
            value = {"Origin": "*", "Methods": "GET, POST, OPTIONS", "Headers": "Content-Type, Authorization"}[name]
            self.send_header(f"Access-Control-Allow-{name}", value)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply("text/plain")

    def do_GET(self):
        self.reply("application/json", json.dumps({"status": "ok", "gpu_name": "test", "max_seq": 65536}).encode())

    def do_POST(self):
        messages = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["messages"]
        if messages[-1]["role"] == "tool":
            delta = {"content": "結果は **" + messages[-1]["content"] + "** です"}
        else:
            arguments = json.dumps({"path": "春.txt", "content": "桜\n"})
            delta = {"tool_calls": [{"id": "c1", "function": {"name": "write_file", "arguments": arguments}}]}
        events = [{"choices": [{"delta": {"reasoning_content": "考え中"}}]}, {"choices": [{"delta": delta}]}]
        self.reply("text/event-stream", b"".join(b"data: " + json.dumps(e).encode() + b"\n\n" for e in events) + b"data: [DONE]\n\n")

    def log_message(self, *args):
        pass


class Api(app.Api):
    def wake(self, size):
        return ""


def check(window, folder):
    js = window.evaluate_js

    def until(expression):
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                value = js(expression)
            except Exception:  # the page is still loading
                value = None
            if value:
                return value
            time.sleep(0.2)
        raise AssertionError(f"never became true: {expression}")

    until("typeof showFolder === 'function' && document.querySelectorAll('.starter').length === 4")
    until("!!(window.pywebview && window.pywebview.api && window.pywebview.api.set_folder)")
    js(f"api.then((a) => a.set_folder({json.dumps(str(folder))})).then(showFolder); 0")
    until(f"folderBtn.innerText.trim() === {json.dumps(folder.name)}")
    js("inputEl.value = 'ファイルを作って'; sendMessage(); 0")
    assert until("document.querySelector('.approval-title')?.textContent") == "新規作成: 春.txt"
    assert not (folder / "春.txt").exists()  # nothing happens before the user agrees
    js("document.querySelector('.approval .btn.primary').click(); 0")
    until("!generating && messages.length === 4")
    assert (folder / "春.txt").read_text("utf-8") == "桜\n"
    assert js("chatEl.lastElementChild.querySelector('.answer strong').textContent") == "Saved 春.txt"
    until("document.querySelectorAll('.chat-row').length === 1")
    assert app.Api(0).list_chats()[0]["title"] == "ファイルを作って"
    js("document.getElementById('ctxPop').showPopover(); 0")
    inside = "(() => { const r = document.getElementById('ctxPop').getBoundingClientRect(); return r.width > 200 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()"
    assert until(inside)
    if sys.platform == "win32":  # the model is unloaded sooner while the window is minimized
        for change, minimized in ((window.minimize, True), (window.restore, False)):
            change()
            deadline = time.time() + 10
            while app.MINIMIZED.exists() != minimized:
                assert time.time() < deadline, f"minimized should be {minimized}"
                time.sleep(0.1)
    if len(sys.argv) > 1:  # a picture of the screen, to look at the result on systems we do not have here
        time.sleep(1)
        subprocess.run({"darwin": ["screencapture", "-x"], "linux": ["import", "-window", "root"]}[sys.platform] + [sys.argv[1]], check=True)


def main():
    threading.Timer(120, lambda: (print("timed out", flush=True), os._exit(1))).start()
    failed = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp = Path(tmp).resolve()
        app.STATE, app.HISTORY, app.MINIMIZED = tmp / "studio", tmp / "history", tmp / "minimized"
        folder = tmp / "作業"
        folder.mkdir()
        server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        page_port = app.open_window(Api(server.server_port), server.server_port)

        def run():
            window = webview.windows[0]
            try:
                check(window, folder)
            except Exception:
                failed.append(traceback.format_exc())
            window.destroy()

        webview.start(run, private_mode=False, storage_path=str(tmp / "webview"), http_port=page_port)
    print(failed[0] if failed else "ok", flush=True)
    os._exit(bool(failed))


if __name__ == "__main__":
    main()
