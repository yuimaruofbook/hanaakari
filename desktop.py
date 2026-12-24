"""The few things that differ between Windows, macOS and Linux."""
import ctypes
import os
import socket
import subprocess
import sys

WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
if sys.platform == "linux":
    os.environ.setdefault("PYWEBVIEW_GUI", "qt")  # what install.py sets up; pywebview would try GTK first
if MAC:
    # Python's web servers ask the network for the name of 127.0.0.1 when they start. macOS then shows a permission
    # dialog and the window stays blank for half a minute. The name is not used.
    socket.getfqdn = lambda name="": name
NO_CONSOLE = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {}


def python():
    """The interpreter for the model server. On Windows the window itself runs without a console, in pythonw.exe."""
    return os.path.join(os.path.dirname(sys.executable), "python.exe") if WINDOWS else sys.executable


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


def only_instance(folder):
    """False if the app is already running. The claim is held until this process ends."""
    global _claim
    if WINDOWS:
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        _claim = k32.CreateMutexW(None, False, "HanaakariDesktop")
        already_exists = 183
        return ctypes.get_last_error() != already_exists
    import fcntl
    _claim = open(folder / "app.lock", "w")
    try:
        fcntl.flock(_claim, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return False
    return True


def color_caption(window, background, text):
    """Colour the title bar like the page: Windows 11 only, the other systems do not offer it."""
    if not WINDOWS:
        return
    hwnd = ctypes.c_void_p(window.native.Handle.ToInt64())
    for attribute, value in ((35, background), (36, text)):  # DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR
        red, green, blue = bytes.fromhex(value.lstrip("#"))
        colorref = ctypes.c_uint32(red | green << 8 | blue << 16)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, attribute, ctypes.byref(colorref), 4)
