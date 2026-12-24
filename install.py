"""Sets up the app in this folder: Python packages, the obscura browser and a launcher. Run install.cmd or install.sh.

The model itself (about 4.8 GB) is downloaded by the engine when it is first needed.
"""
import ctypes
import hashlib
import io
import os
import platform
import plistlib
import shlex
import shutil
import struct
import subprocess
import sys
import tarfile
import urllib.request
import uuid
import zipfile
from pathlib import Path

import desktop

HERE = Path(__file__).resolve().parent
WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
PYTHON = HERE / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
OBSCURA_URL = "https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.9/"
OBSCURA = {  # the systems the model's engine supports, with the SHA-256 of the browser for each
    ("win32", "AMD64"): ("obscura-x86_64-windows.zip", "3f0b770e5eee4aa2f3de8c0fff871cab47f5ec3c315312f7659b420acc9554e9"),
    ("linux", "x86_64"): ("obscura-x86_64-linux.tar.gz", "c96b3997f6a9993b113d3f680d4c0799583dace51bc6329803b34d9ec9c71b25"),
    ("darwin", "arm64"): ("obscura-aarch64-macos.tar.gz", "4b3dbc9326c935954c6e7f7f119d5e0919b7e9c8647e713f415b87bd036813ca"),
}


def packages():
    def uv(*args):
        subprocess.run([os.environ.get("UV", "uv"), *args], check=True, cwd=HERE)

    uv("venv", "--clear", "--python", "3.13", ".venv")
    install = ("pip", "install", "--python", str(PYTHON))
    if not MAC:  # cu130, not the cu126 build the vendor suggests: RTX 50 GPUs need it
        uv(*install, "torch==2.14.1+cu130", "--index-url", "https://download.pytorch.org/whl/cu130")
    # The date pins every indirect dependency to what was tested.
    window = "pywebview[pyside6]==6.2.1" if sys.platform == "linux" else "pywebview==6.2.1"
    uv(*install, "fermion-research==0.3.25", window, "--exclude-newer", "2026-12-25T00:00:00Z")
    if WINDOWS:  # about 1.3 GB the text engine never loads: speech packages, cuDNN, headers and link libraries
        uv("pip", "uninstall", "--python", str(PYTHON), "scipy", "transformers", "soundfile")
        torch = HERE / ".venv" / "Lib" / "site-packages" / "torch"
        shutil.rmtree(torch / "include")
        unused = ["cudnn_*64_9.dll", "cusolverMg64_12.dll", "nvrtc64_130_0.alt.dll", "curand64_10.dll", "nvperf_host.dll",
                  "cufftw64_12.dll", "*.lib"]
        for path in [p for pattern in unused for p in (torch / "lib").glob(pattern)]:
            path.unlink()


def browser():
    name, digest = OBSCURA[sys.platform, platform.machine()]
    with urllib.request.urlopen(OBSCURA_URL + name) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        sys.exit(f"{name} does not have the expected SHA-256; nothing was installed from it")
    target = HERE / "bin"
    if name.endswith(".zip"):
        zipfile.ZipFile(io.BytesIO(data)).extractall(target)
    else:
        tarfile.open(fileobj=io.BytesIO(data)).extractall(target, filter="data")


def set_app_id(shortcut):
    """Mark a shortcut as belonging to the app's window, so that pinning either to the taskbar gives one icon."""
    class Key(ctypes.Structure):
        _fields_ = [("format", ctypes.c_byte * 16), ("id", ctypes.c_uint32)]

    class Value(ctypes.Structure):
        _fields_ = [("type", ctypes.c_uint16), ("reserved", ctypes.c_uint16 * 3), ("text", ctypes.c_wchar_p), ("rest", ctypes.c_void_p)]

    def method(index, *arguments):  # of the COM interface IPropertyStore
        table = ctypes.cast(store, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        call = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, *(ctypes.c_void_p for _ in arguments))
        return call(table[index])(store, *arguments)

    interface = (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99").bytes_le)
    app_id = Key((ctypes.c_byte * 16).from_buffer_copy(uuid.UUID("9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3").bytes_le), 5)
    string, read_write = 31, 2
    store = ctypes.c_void_p()
    ctypes.OleDLL("ole32").CoInitialize(None)
    ctypes.OleDLL("shell32").SHGetPropertyStoreFromParsingName(
        ctypes.c_wchar_p(shortcut), None, read_write, ctypes.byref(interface), ctypes.byref(store))
    method(6, ctypes.byref(app_id), ctypes.byref(Value(string, text=desktop.APP_ID)))  # SetValue
    method(7)  # Commit
    method(2)  # Release


def launcher():
    """An icon to start the app. Returns where it is."""
    app = HERE / "app.py"
    if WINDOWS:
        script = ("foreach($f in 'Desktop','Programs'){$p=[Environment]::GetFolderPath($f)+'\\'+$env:NAME+'.lnk';"
                  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($p);$s.TargetPath=$env:TARGET;"
                  "$s.Arguments='\"'+$env:APP+'\"';$s.WorkingDirectory=$env:FOLDER;$s.IconLocation=$env:ICON;$s.Save();"
                  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$p}")
        env = {**os.environ, "NAME": desktop.TITLE, "TARGET": str(PYTHON.with_name("pythonw.exe")), "APP": str(app),
               "FOLDER": str(HERE), "ICON": str(HERE / "docs" / "icon.ico")}
        made = subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True, env=env, stdout=subprocess.PIPE)
        for path in made.stdout.decode("utf-8").splitlines():
            set_app_id(path)
        return "デスクトップとスタートメニューの「花明かり」"
    icon = (HERE / "docs" / "icon.png").read_bytes()
    if MAC:
        contents = Path.home() / "Applications" / "Hanaakari.app" / "Contents"
        for folder in ("MacOS", "Resources"):
            (contents / folder).mkdir(parents=True, exist_ok=True)
        block = b"ic08" + struct.pack(">I", len(icon) + 8) + icon  # a 256-pixel PNG
        (contents / "Resources" / "icon.icns").write_bytes(b"icns" + struct.pack(">I", len(block) + 8) + block)
        (contents / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleName": "花明かり", "CFBundleIdentifier": "io.github.yuimaruofbook.hanaakari", "CFBundleExecutable": "hanaakari",
            "CFBundlePackageType": "APPL", "CFBundleIconFile": "icon", "NSHighResolutionCapable": True}))
        start = contents / "MacOS" / "hanaakari"
        start.write_text(f"#!/bin/sh\nexec {shlex.quote(str(PYTHON))} {shlex.quote(str(app))}\n", "utf-8")
        start.chmod(0o755)
        return str(contents.parent)
    entry = Path.home() / ".local" / "share" / "applications" / "hanaakari.desktop"
    entry.parent.mkdir(parents=True, exist_ok=True)
    entry.write_text(f'[Desktop Entry]\nType=Application\nName=花明かり\nExec="{PYTHON}" "{app}"\nPath={HERE}\n'
                     f'Icon={HERE / "docs" / "icon.png"}\nCategories=Utility;\n', "utf-8")
    return "アプリ一覧の「花明かり」"


def main():
    if (sys.platform, platform.machine()) not in OBSCURA:
        sys.exit("対応環境: Windows (x64) / Linux (x86_64) と NVIDIA GPU、または Apple シリコンの Mac です。")
    packages()
    browser()
    print(f"\nインストールが終わりました。{launcher()} から起動できます。")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
