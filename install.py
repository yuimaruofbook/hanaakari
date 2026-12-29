"""Sets up the app in this folder: the engine's Python packages, two helper programs and a launcher. Run install.cmd or install.sh.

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

HERE = Path(__file__).resolve().parent
WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
PYTHON = HERE / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")
PROGRAM = HERE / ("hanaakari.exe" if WINDOWS else "hanaakari")  # comes with a release
TITLE = "花明かり"
APP_ID = "yuimaruofbook.hanaakari"  # as in src/desktop.rs
# The programs beside the engine, for each system the engine supports, with the SHA-256 of the download.
OBSCURA = "https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.9/obscura-"
LEAN_CTX = "https://github.com/yvgude/lean-ctx/releases/download/v3.12.27/lean-ctx-"
TOOLS = {
    ("win32", "AMD64"): {
        OBSCURA + "x86_64-windows.zip": "3f0b770e5eee4aa2f3de8c0fff871cab47f5ec3c315312f7659b420acc9554e9",
        LEAN_CTX + "x86_64-pc-windows-msvc.zip": "30b0b6a127a94b02bee60ce804eb60bdeb10a64eb6a76f5fd9e6f84397706b84"},
    ("linux", "x86_64"): {
        OBSCURA + "x86_64-linux.tar.gz": "c96b3997f6a9993b113d3f680d4c0799583dace51bc6329803b34d9ec9c71b25",
        LEAN_CTX + "x86_64-unknown-linux-musl.tar.gz": "987f83d315a227a73ea9252887ad0b41b523aaa4a8e5d8625c7cc41f541bb917"},
    ("darwin", "arm64"): {
        OBSCURA + "aarch64-macos.tar.gz": "4b3dbc9326c935954c6e7f7f119d5e0919b7e9c8647e713f415b87bd036813ca",
        LEAN_CTX + "aarch64-apple-darwin.tar.gz": "800c4650b2942e8ca4b66abf353a228e5805121deb5b1d776d55c35dece561a9"},
}


def setup_user_dir():
    """Ensure Documents/Hanaakari/prompts and history exist, migrating legacy history if present."""
    user_dir = Path.home() / "Documents" / "Hanaakari"
    (user_dir / "prompts").mkdir(parents=True, exist_ok=True)
    history_dir = user_dir / "history"
    history_dir.mkdir(parents=True, exist_ok=True)
    legacy_history = HERE / "history"
    if legacy_history.is_dir():
        for item in legacy_history.iterdir():
            dest = history_dir / item.name
            if not dest.exists():
                shutil.move(str(item), str(dest))
        if not any(legacy_history.iterdir()):
            legacy_history.rmdir()


def relocate():
    """On macOS, move release installs out of ~/Downloads into ~/Library/Application Support/Hanaakari."""
    if not MAC or (HERE / "Cargo.toml").exists():
        return None
    target = Path.home() / "Library" / "Application Support" / "Hanaakari"
    if HERE == target:
        return os.environ.get("HANAAKARI_INSTALL_ORIGIN")
    target.mkdir(parents=True, exist_ok=True)
    keep_existing = {".venv", "history", "backup", "notes", "studio"}
    for item in HERE.iterdir():
        if item.name in keep_existing or item.name.startswith("."):
            continue
        dest = target / item.name
        if dest.is_dir() and not dest.is_symlink():
            shutil.rmtree(dest)
        elif dest.exists() or dest.is_symlink():
            dest.unlink()
        if item.is_dir():
            shutil.copytree(item, dest)
        else:
            shutil.copy2(item, dest)
    env = {**os.environ, "HANAAKARI_INSTALL_ORIGIN": str(HERE)}
    os.execve(sys.executable, [sys.executable, str(target / "install.py"), *sys.argv[1:]], env)

def packages():
    def uv(*args):
        subprocess.run([os.environ.get("UV", "uv"), *args], check=True, cwd=HERE)

    uv("venv", "--clear", "--python", "3.13", ".venv")
    install = ("pip", "install", "--python", str(PYTHON))
    if not MAC:  # cu130, not the cu126 build the vendor suggests: RTX 50 GPUs need it
        uv(*install, "torch==2.14.1+cu130", "--index-url", "https://pytorch.org")
    uv(*install, "fermion-research")
    if WINDOWS:  # about 1.3 GB the text engine never loads: speech packages, cuDNN, headers and link libraries
        uv("pip", "uninstall", "--python", str(PYTHON), "scipy", "transformers", "soundfile")
        torch = HERE / ".venv" / "Lib" / "site-packages" / "torch"
        shutil.rmtree(torch / "include")
        unused = ["cudnn_*64_9.dll", "cusolverMg64_12.dll", "nvrtc64_130_0.alt.dll", "curand64_10.dll", "nvperf_host.dll",
                  "cufftw64_12.dll", "*.lib"]
        for path in [p for pattern in unused for p in (torch / "lib").glob(pattern)]:
            path.unlink()


def program():
    source = (HERE / "Cargo.toml").exists() and shutil.which("cargo")
    if PROGRAM.exists() and not source:  # it came with a release; one built from source may be older than the source
        return
    if not shutil.which("cargo"):
        sys.exit("プログラム本体がありません。GitHub の Releases から、お使いのOS用のファイルをダウンロードしてください。")
    subprocess.run(["cargo", "build", "--release", "--locked"], check=True, cwd=HERE)
    PROGRAM.unlink(missing_ok=True)
    shutil.copy2(HERE / "target" / "release" / PROGRAM.name, PROGRAM)
    if MAC:
        subprocess.run(["codesign", "--force", "--sign", "-", str(PROGRAM)], check=True)


def tools():
    target = HERE / "bin"
    for url, digest in TOOLS[sys.platform, platform.machine()].items():
        with urllib.request.urlopen(url) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != digest:
            sys.exit(f"{url} does not have the expected SHA-256; nothing was installed from it")
        if url.endswith(".zip"):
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
    method(6, ctypes.byref(app_id), ctypes.byref(Value(string, text=APP_ID)))  # SetValue
    method(7)  # Commit
    method(2)  # Release


def launcher():
    """An icon to start the app. Returns where it is."""
    if WINDOWS:
        script = ("foreach($f in 'Desktop','Programs'){$p=[Environment]::GetFolderPath($f)+'\'+$env:NAME+'.lnk';"
                  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($p);$s.TargetPath=$env:TARGET;"
                  "$s.Arguments='';$s.WorkingDirectory=$env:FOLDER;$s.IconLocation=$env:ICON;$s.Save();"
                  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$p}")
        env = {**os.environ, "NAME": TITLE, "TARGET": str(PROGRAM), "FOLDER": str(HERE), "ICON": str(HERE / "docs" / "icon.ico")}
        made = subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True, env=env, stdout=subprocess.PIPE)
        for path in made.stdout.decode("utf-8").splitlines():
            set_app_id(path)
        return "デスクトップとスタートメニューの「花明かり」"
    icon = (HERE / "docs" / "icon.png").read_bytes()
    if MAC:
        app = Path.home() / "Applications" / "Hanaakari.app"
        contents = app / "Contents"
        for folder in ("MacOS", "Resources"):
            (contents / folder).mkdir(parents=True, exist_ok=True)
        iconset = contents / "Resources" / "icon.iconset"
        iconset.mkdir(exist_ok=True)
        png = HERE / "docs" / "icon.png"
        for size in (16, 32, 128, 256, 512):
            subprocess.run(["sips", "-z", str(size), str(size), str(png), "--out", str(iconset / f"icon_{size}x{size}.png")],
                           check=True, stdout=subprocess.DEVNULL)
            subprocess.run(["sips", "-z", str(size * 2), str(size * 2), str(png), "--out", str(iconset / f"icon_{size}x{size}@2x.png")],
                           check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(contents / "Resources" / "icon.icns")], check=True)
        shutil.rmtree(iconset)
        (contents / "Info.plist").write_bytes(plistlib.dumps({
            "CFBundleName": "花明かり", "CFBundleIdentifier": "io.github.yuimaruofbook.hanaakari", "CFBundleExecutable": "hanaakari",
            "CFBundlePackageType": "APPL", "CFBundleIconFile": "icon.icns", "NSHighResolutionCapable": True}))
        start = contents / "MacOS" / "hanaakari"
        start.unlink(missing_ok=True)
        start.symlink_to(PROGRAM)
        subprocess.run(["touch", str(app)], check=False)
        return str(app)
    entry = Path.home() / ".local" / "share" / "applications" / "hanaakari.desktop"
    entry.parent.mkdir(parents=True, exist_ok=True)
    entry.write_text(f'[Desktop Entry]\nType=Application\nName=花明かり\nExec="{PROGRAM}"\nPath={HERE}\n'
                     f'Icon={HERE / "docs" / "icon.png"}\nCategories=Utility;\n', "utf-8")
    return "アプリ一覧の「花明かり」"


def main():
    if (sys.platform, platform.machine()) not in TOOLS:
        sys.exit("対応環境: Windows (x64) / Linux (x86_64) と NVIDIA GPU、または Apple シリコンの Mac です。")
    origin = relocate()
    setup_user_dir()
    program()
    packages()
    tools()
    print(f"インストールが終わりました。{launcher()} から起動できます。")
    if origin:
        print(f"インストール先は {HERE} です。元のフォルダ ({origin}) は削除しても構いません。")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
