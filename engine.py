"""The engine: serves the model until the window closes or nothing was asked for a while. Started by the window (src/api.rs)
only while the model is needed, because Neutrino-2 comes as a Python package.

engine.py <process id of the window> <port> <context size in tokens>
"""
import ctypes
import os
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
MINIMIZED = ROOT / "studio" / "minimized"  # exists while the window is minimized
IDLE_SECONDS = int(os.environ.get("HANAAKARI_IDLE_SECONDS", "180"))
MINIMIZED_IDLE_SECONDS = min(60, IDLE_SECONDS)
# NVIDIA: the 4-bit cache takes a quarter of the memory at the same speed (gpu.py makes it work above 60K tokens).
# No draft head: measured on an RTX 5060 Ti, it slowed Japanese by 25% and took 1.3 GB more.
ENGINE_OPTIONS = ["--kv", "auto"] if MAC else ["--kv", "balanced", "--no-spec"]


def parent_check(pid):
    """A function that tells whether the process `pid`, which started this one, is still running."""
    if not WINDOWS:
        return lambda: os.getppid() == pid  # an orphan gets another parent
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.OpenProcess.restype = ctypes.c_void_p
    k32.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    synchronize, still_running = 0x00100000, 0x102
    handle = k32.OpenProcess(synchronize, False, pid)
    return lambda: bool(handle) and k32.WaitForSingleObject(handle, 0) == still_running


def main(parent_pid, port, tokens):
    parent_runs = parent_check(int(parent_pid))

    from fermion._neutrino2 import runtime, server
    from fermion._neutrino2.runtime import ColliderRuntime
    limits = None
    if not MAC:
        import gpu
        limits = gpu.Limits(runtime, int(tokens))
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

    feed = server.StreamParser.feed

    def feed_with_progress(self, text, final=False):
        """The engine sends a tool call only when it is complete. A whole file takes minutes, so show it growing."""
        before = len(self.tool_buf) if self.mode == "tool" else 0
        events = feed(self, text, final)
        if self.mode == "tool" and len(self.tool_buf) > before:
            events.append(("tool_text", self.tool_buf[before:]))
        return events

    server.StreamParser.feed = feed_with_progress

    def watch():
        while parent_runs():
            time.sleep(1)
            idle = time.monotonic() - last_used if last_used and not active else 0
            limit = MINIMIZED_IDLE_SECONDS if MINIMIZED.exists() else IDLE_SECONDS
            if idle > limit or idle > 10 and limits and limits.wanted_by_others():
                break
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()
    from fermion.cli import main as serve

    sys.argv = ["fermion", "serve", "neutrino-2", "--host", "127.0.0.1", "--port", port,
                "--parallel", "1", "--ctx", tokens, *ENGINE_OPTIONS]
    serve()


if __name__ == "__main__":
    main(*sys.argv[1:4])
