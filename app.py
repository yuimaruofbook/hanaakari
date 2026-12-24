"""Hanaakari: a window with saved chats around the Neutrino-2 model, which is loaded on demand and unloaded when idle."""
import datetime
import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import webview

import browser
import desktop
import files
import loops
import ui
from desktop import MAC

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "studio"
LOG = STATE / "app-server.log"
HISTORY = ROOT / "history"
INSTRUCTIONS = ROOT / "AGENTS.md"
MINIMIZED = STATE / "minimized"  # exists while the window is minimized; tells the model process to wait less
# The files the engine loads: https://huggingface.co/FermionResearch/Neutrino-2 and Neutrino-2-Draft
WEIGHTS = [ROOT / "models" / name for name in (
    ("neutrino-2-mac.weights", "neutrino-2-draft-mac-v4.weights") if MAC else ("neutrino-2-server.weights",))]
IDLE_SECONDS = int(os.environ.get("HANAAKARI_IDLE_SECONDS", "180"))
MINIMIZED_IDLE_SECONDS = min(60, IDLE_SECONDS)

# Context sizes the user can pick. GPU memory in GB, measured on an RTX 5060 Ti: "gpu" during a chat, "peak" while
# reading a text that fills the context.
SIZES = {
    "16K": {"tokens": 16384, "gpu": 6.7, "peak": 7.2},
    "32K": {"tokens": 32768, "gpu": 6.8, "peak": 7.5},
    "64K": {"tokens": 65536, "gpu": 7.1, "peak": 8.3},
    "96K": {"tokens": 98304, "gpu": 7.3, "peak": 9.3},
    "131K": {"tokens": 131072, "gpu": 7.6, "peak": 9.5},
}
if MAC:  # not measured there; the vendor states 6.3 GB of RAM in total for 131K
    SIZES = {name: {"tokens": size["tokens"]} for name, size in SIZES.items()}
# NVIDIA: the 4-bit cache takes a quarter of the memory at the same speed (gpu.py makes it work above 60K tokens).
# No draft head: measured on an RTX 5060 Ti, it slowed Japanese by 25% and took 1.3 GB more.
ENGINE_OPTIONS = ["--kv", "auto"] if MAC else ["--kv", "balanced", "--no-spec"]


def run_server(parent_pid, port, size):
    """Child process: serve the model; exit when the window process ends or nothing was generated for IDLE_SECONDS."""
    parent_runs = desktop.parent_check(int(parent_pid))

    from fermion._neutrino2 import runtime
    from fermion._neutrino2.runtime import ColliderRuntime
    limits = None
    if not MAC:
        import gpu
        limits = gpu.Limits(runtime, SIZES[size]["tokens"])
    generate = ColliderRuntime.generate_stream
    active = set()
    last_used = None  # the idle clock starts when the model is loaded

    def tracked(*args, **kwargs):
        nonlocal last_used
        token = object()
        active.add(token)
        try:
            yield from generate(*args, **kwargs)
        finally:
            if limits:
                limits.rest()
            last_used = time.monotonic()
            active.discard(token)

    ColliderRuntime.generate_stream = tracked
    init = ColliderRuntime.__init__

    def tracked_init(*args, **kwargs):
        nonlocal last_used
        init(*args, **kwargs)
        if limits:
            limits.loaded(args[0].engine)
        last_used = time.monotonic()

    ColliderRuntime.__init__ = tracked_init

    def watch():
        while parent_runs():
            time.sleep(1)
            idle = time.monotonic() - last_used if last_used and not active else 0
            limit = MINIMIZED_IDLE_SECONDS if MINIMIZED.exists() else IDLE_SECONDS
            if idle > limit or idle > 10 and limits and limits.wanted_by_others():
                break
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()
    from fermion.cli import main

    # No draft head: measured here, it slowed Japanese by 25% and took 1.3 GB more.
    sys.argv = ["fermion", "serve", "neutrino-2", "--host", "127.0.0.1", "--port", port,
                "--parallel", "1", "--ctx", str(SIZES[size]["tokens"]), *ENGINE_OPTIONS]
    main()


def pick_port(preferred):
    for port in (preferred, 0):
        with socket.socket() as s:
            if not desktop.WINDOWS:  # a port closed a moment ago still counts as taken there; on Windows this would steal it
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    raise OSError("No free local port")


def start_server(port, size):
    STATE.mkdir(exist_ok=True)
    env = {**os.environ, "FERMION_HOME": str(ROOT), "PYTHONUTF8": "1",
           "CUBLAS_WORKSPACE_CONFIG": ":16:8",  # its smallest buffer: 50 to 90 MB less on the GPU, same speed
           "MIMALLOC_PURGE_DELAY": "0",  # return freed main memory at once: 0.9 GB less after loading
           "OMP_NUM_THREADS": "4"}  # by default loading takes every core, for only a few seconds less
    # Normal priority: with a lower one, loading took over 2 minutes whenever another program kept the CPU busy.
    if all(w.exists() for w in WEIGHTS):
        env["HF_HUB_OFFLINE"] = "1"  # nothing left to fetch; without weights the runtime downloads and verifies them
    with LOG.open("wb") as log:
        return subprocess.Popen(
            [desktop.python(), "-u", str(ROOT / "app.py"), "--server", str(os.getpid()), str(port), size],
            cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **desktop.NO_CONSOLE,
        )


def stop_server(proc, port):
    """Returns once the port is closed: a dying server must not be mistaken for the next one."""
    proc.kill()
    proc.wait()
    while True:
        with socket.socket() as s:
            s.settimeout(0.5)
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return
        time.sleep(0.1)


def wait_ready(proc, port):
    """True once the server answers, False if it exited first."""
    while proc.poll() is None:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=2):
                return True
        except OSError:
            time.sleep(0.5)
    return False


def chat_path(chat_id):
    if not re.fullmatch(r"[a-z0-9]{1,40}", chat_id):
        raise ValueError("bad chat id")
    return HISTORY / f"{chat_id}.json"


# How app.js puts attached files into a message.
ATTACHED = re.compile(r'<attached_file name="([^"]*)">\n.*?\n</attached_file>\s*', re.S)


class Api:
    """Called from the page. Underscore names stay private to Python."""

    def __init__(self, port):
        self._port = port
        self._proc = None
        self._size = None
        self._root = None
        self._lock = threading.Lock()
        self._browser = browser.Browser()

    def instructions(self):
        return INSTRUCTIONS.read_text("utf-8")  # read every time, so edits apply to the next message

    def chat_context(self, web):
        parts = [self.instructions()] + ([browser.RULES] if web else [])
        if self._root:
            parts.append(files.RULES.format(root=self._root))
        parts.append(f"Today is {datetime.date.today():%Y-%m-%d}.")
        return {"system": "\n\n".join(parts),
                "tools": (browser.TOOLS if web else []) + (files.TOOLS if self._root else [])}

    def pick_folder(self):
        """Let the user choose the working folder. Returns its path, or "" when cancelled."""
        chosen = webview.windows[0].create_file_dialog(webview.FileDialog.FOLDER, directory=str(self._root or ""))
        return self.set_folder(chosen[0]) if chosen else ""

    def set_folder(self, path):
        """Use this folder from now on. Returns its path, or "" for none (also when it no longer exists)."""
        self._root = Path(path).resolve() if path and Path(path).is_dir() else None
        return str(self._root or "")

    def run_tool(self, name, args):
        if name in files.NAMES:
            return files.run(self._root, name, args) if self._root else "Error: no working folder is selected"
        return self._browser.run(name, args)

    def preview_change(self, name, args):
        return files.preview(self._root, name, args) if self._root else {"error": "Error: no working folder is selected"}

    def caption(self, background, text):
        desktop.color_caption(webview.windows[0], background, text)

    def close_browser(self):
        self._browser.close()

    def loop_condition(self, request, i, k):
        return loops.condition(request, i, k)

    def loop_update(self, state, reply, i, k):
        return loops.update(state, reply, i, k)

    def wake(self, size):
        """Load the model with this context size if needed and wait for it. Returns an error text, or "" when ready."""
        with self._lock:
            running = self._proc is not None and self._proc.poll() is None
            if running and self._size != size:
                stop_server(self._proc, self._port)
                running = False
            if not running:
                self._size = size
                self._proc = start_server(self._port, size)
            if wait_ready(self._proc, self._port):
                return ""
        tail = "\n".join(LOG.read_text("utf-8", "replace").splitlines()[-8:])
        return "モデルを読み込めませんでした。GPUを使っている他のソフトを終了して、もう一度送信してください。\n" + tail

    def release(self):
        """Unload the model now."""
        with self._lock:
            if self._proc:
                stop_server(self._proc, self._port)

    def list_chats(self):
        # shortcut: reads every chat to get its title, add an index if thousands of chats make this slow
        chats = []
        for path in sorted(HISTORY.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                first = json.loads(path.read_text("utf-8"))[0]["content"]
            except (OSError, ValueError, LookupError, TypeError):
                continue  # a damaged file must not hide the other chats
            names = ATTACHED.findall(first)
            title = " ".join(ATTACHED.sub("", first).split()) or ", ".join(names)
            chats.append({"id": path.stem, "title": title[:60]})
        return chats

    def load_chat(self, chat_id):
        return json.loads(chat_path(chat_id).read_text("utf-8"))

    def save_chat(self, chat_id, messages):
        path = chat_path(chat_id)
        HISTORY.mkdir(exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(messages, ensure_ascii=False), "utf-8")
        os.replace(tmp, path)  # a crash while writing must not damage the saved chat

    def delete_chat(self, chat_id):
        chat_path(chat_id).unlink(missing_ok=True)


def open_window(api, port):
    """Create the window. Returns the port its page is served from: browser storage belongs to it, so it stays the same."""
    page = STATE / "page" / "ui.html"  # alone in its folder, because the whole folder is served to the window
    page.parent.mkdir(parents=True, exist_ok=True)
    page.write_text(ui.render(port, SIZES, "モデルを読み込み中です（約30秒）…" if all(w.exists() for w in WEIGHTS)
                              else "モデル（約4.8GB）をダウンロード中です。時間がかかります…"), "utf-8")
    window = webview.create_window(desktop.TITLE, str(page), js_api=api, width=1280, height=850, text_select=True)
    MINIMIZED.unlink(missing_ok=True)
    window.events.minimized += lambda: MINIMIZED.touch()
    window.events.restored += lambda: MINIMIZED.unlink(missing_ok=True)
    window.events.maximized += lambda: MINIMIZED.unlink(missing_ok=True)
    return pick_port(42001)


def main():
    STATE.mkdir(exist_ok=True)
    if not desktop.only_instance(STATE):
        if not desktop.show_running():
            webview.create_window(desktop.TITLE, html="<p style='font:16px sans-serif'>花明かりはすでに起動しています。</p>",
                                  width=420, height=140)
            webview.start()
        return

    desktop.claim_taskbar_icon()
    port = pick_port(8000)
    api = Api(port)
    page_port = open_window(api, port)
    try:
        webview.start(private_mode=False, storage_path=str(STATE / "webview"), http_port=page_port,
                      icon=str(ROOT / "docs" / ("icon.ico" if desktop.WINDOWS else "icon.png")))
    finally:
        api.close_browser()
        if api._proc:
            api._proc.kill()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--server"]:
        run_server(*sys.argv[2:5])
    else:
        main()
