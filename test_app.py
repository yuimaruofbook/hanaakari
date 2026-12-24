"""Checks without a window or a model. Run it with the Python in .venv."""
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import torch

import app
import browser
import files
import gpu
import loops
import ui

with socket.create_server(("127.0.0.1", 0)) as server:
    used = server.getsockname()[1]
    assert app.pick_port(used) != used
    client = socket.create_connection(("127.0.0.1", used))
    server.accept()[0].close()  # closed by the server first: the port lingers
    client.close()
assert app.pick_port(used) == used

page = ui.render(8000, app.SIZES, "loading")  # raises if a patch no longer matches the bundled page
assert "{{" not in page and "http://127.0.0.1:8000" in page

with tempfile.TemporaryDirectory() as tmp:
    app.HISTORY = Path(tmp) / "history"
    api = app.Api(0)
    assert api.list_chats() == []
    chat = [{"role": "user", "content": "こんにちは\n元気?"}, {"role": "assistant", "content": "はい"}]
    api.save_chat("abc1", chat)
    (app.HISTORY / "broken.json").write_text("{", "utf-8")
    assert api.load_chat("abc1") == chat
    files_only = '<attached_file name="a b.txt">\nx\n</attached_file>\n\n'
    api.save_chat("abc2", [{"role": "user", "content": files_only + "要約して"}])
    assert {c["id"]: c["title"] for c in api.list_chats()}["abc2"] == "要約して"
    api.save_chat("abc2", [{"role": "user", "content": files_only}])
    assert {c["id"]: c["title"] for c in api.list_chats()}["abc2"] == "a b.txt"
    api.delete_chat("abc2")
    assert api.list_chats() == [{"id": "abc1", "title": "こんにちは 元気?"}]
    for bad in ("../app", "a/b", "", "a.b"):
        try:
            api.save_chat(bad, chat)
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    api.delete_chat("abc1")
    assert api.list_chats() == []

api = app.Api(0)
assert api.chat_context(False)["tools"] == [] and "Ponytail" in api.chat_context(False)["system"]
for url in ("file:///C:/Windows/win.ini", "C:/Windows/win.ini", "javascript:alert(1)", ""):
    assert api.run_tool("open_page", {"url": url}) == "Error: only http and https pages can be opened", url
assert api.run_tool("open_page", {}).startswith("Error")
assert api.run_tool("nope", {}).startswith("Error")
assert api.run_tool("list_files", {}) == "Error: no working folder is selected"
assert api.set_folder("Z:/does/not/exist") == "" and api.set_folder(".") and len(api.chat_context(False)["tools"]) == 7

def edit(beta, find, replace):
    return f'<edit beta="{beta}"><find>{find}</find><replace>{replace}</replace></edit>'


state = "A is 1.\nB is 2.\nB is 2."
assert loops.update(state, edit(0.9, "A is 1.", "A is 3."), 2, 2) == ("A is 3.\nB is 2.\nB is 2.", 1, 1)
assert loops.update(state, "SETTLED", 2, 2) == (state, 0, 0)
assert loops.update(state, edit(0.9, "B is 2.", "B is 5."), 2, 2)[1] == 0  # ambiguous place
assert loops.update(state, edit(0.9, "C", "D") + edit("1.2.3", "A", "Z"), 2, 2)[1:] == (0, 2)
assert loops.update(state, edit(0.65, "A is 1.", "A is 3."), 2, 4)[1] == 1  # halfway: a fairly sure edit is enough
assert loops.update(state, edit(0.65, "A is 1.", "A is 3."), 4, 4)[1] == 0  # last loop: it is not
assert "tau=1.00, budget kappa=0.50" in loops.condition("q", 2, 2)
assert "tau=0.50, budget kappa=1.00" in loops.condition("q", 2, 4)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp).resolve() / "work"
    (root / "sub").mkdir(parents=True)
    (root.parent / "secret.txt").write_text("secret", "utf-8")
    files.BACKUP = root.parent / "backup"
    sjis = root / "日本語.txt"
    sjis.write_bytes("一行目\r\n二行目\r\n".encode("cp932"))
    (root / "bin.dat").write_bytes(b"a\0b")

    def do(name, **args):
        return files.run(root, name, args)

    reserved = ("a.txt:hidden", "NUL") if sys.platform == "win32" else ()
    for bad in ("../secret.txt", str(root.parent / "secret.txt"), "sub/../../secret.txt", *reserved):
        for name in ("read_file", "write_file", "delete_file"):
            assert do(name, path=bad, content="x").startswith("Error"), (name, bad)
        assert do("move_file", path="bin.dat", new_path=bad).startswith("Error"), bad
    assert (root.parent / "secret.txt").read_text("utf-8") == "secret"
    outside = root.parent / "outside"
    outside.mkdir()
    (outside / "s.txt").write_text("secret", "utf-8")
    if sys.platform == "win32":  # a junction needs no special rights, a symbolic link does
        subprocess.run(["cmd", "/c", "mklink", "/J", str(root / "link"), str(outside)], check=True, capture_output=True)
    else:
        (root / "link").symlink_to(outside)
    assert do("read_file", path="link/s.txt").startswith("Error")
    assert do("search_files", text="secret") == "No matches." and "s.txt" not in do("list_files")
    (root / "link").rmdir() if sys.platform == "win32" else (root / "link").unlink()
    assert do("write_file", path=".git/hooks/x", content="x").startswith("Error")

    assert do("read_file", path="日本語.txt") == "一行目\n二行目"
    assert do("read_file", path="bin.dat").startswith("Error")
    edit_args = {"path": "日本語.txt", "old_text": "二行目\n", "new_text": "2行目\n三行目\n"}
    shown = files.preview(root, "edit_file", edit_args)
    assert shown["title"] == "編集: 日本語.txt" and "+三行目" in shown["diff"]
    assert "二行目" in sjis.read_bytes().decode("cp932")  # a preview changes nothing
    assert do("edit_file", **edit_args) == "Saved 日本語.txt"
    assert sjis.read_bytes() == "一行目\r\n2行目\r\n三行目\r\n".encode("cp932")  # encoding and line ends stay
    assert do("write_file", path="日本語.txt", content="😀").startswith("Error")  # not in Shift_JIS: nothing is lost
    assert "三行目" in sjis.read_bytes().decode("cp932")
    assert do("edit_file", path="日本語.txt", old_text="行目", new_text="x").startswith("Error")  # ambiguous

    assert do("write_file", path="sub/new/a.py", content="print(1)\n") == "Saved sub/new/a.py"
    assert do("search_files", text="PRINT") == "sub/new/a.py:1: print(1)"
    assert do("list_files", pattern="*.py") == "sub/new/a.py (9 bytes)"
    assert do("move_file", path="sub/new/a.py", new_path="b.py") == "Moved sub/new/a.py to b.py"
    assert do("move_file", path="b.py", new_path="日本語.txt").startswith("Error")  # never overwrites
    assert do("delete_file", path="b.py") == "Deleted b.py" and not (root / "b.py").exists()
    assert do("delete_file", path="sub").startswith("Error")
    kept = sorted(p.name.split("-", 3)[3] for p in files.BACKUP.iterdir())
    assert kept == ["b.py", "日本語.txt"], kept

    (root / "long.txt").write_text("\n".join(f"line {i}" for i in range(5000)), "utf-8")
    first = do("read_file", path="long.txt")
    following = int(first.rsplit("start_line=", 1)[1].rstrip("]"))
    assert do("read_file", path="long.txt", start_line=following).startswith(f"line {following - 1}\n")

class State:
    def __init__(self, tensor):
        self.layers, self.length = [tensor, None], 7


class EngineCache:  # what gpu.py uses of the engine's own cache
    def __init__(self):
        self._entries = {}

    def put(self, adapter, sha, tokens, cache, logits):
        self._entries["key"] = (tokens, cache, logits)


ram = gpu.RamCache(EngineCache(), "cpu", max_bytes=100)
state = State(torch.ones(20))  # 80 bytes, and 4 for each result below
ram.put("a", "b", [1, 2], state, torch.zeros(1))
assert not ram.engine_cache._entries  # nothing stays on the GPU
state.layers[0][0] = 5  # the engine goes on using its own state
length, found, _ = ram.lookup_longest("a", "b", [1, 2, 3])
assert length == 2 and found.length == 7 and found.layers[0].tolist() == [1.0] * 20
assert ram.lookup_longest("a", "b", [1, 9])[0] == 0 and ram.lookup_longest("a", "other", [1, 2])[0] == 0
ram.put("a", "b", [1, 2, 3], state, torch.zeros(1))  # over the limit: the older one goes
assert ram.lookup_longest("a", "b", [1, 2])[0] == 0 and ram.lookup_longest("a", "b", [1, 2, 3, 4])[0] == 3
ram.cur_bytes = 0  # what the engine does after an out-of-memory error
assert ram.lookup_longest("a", "b", [1, 2, 3, 4])[0] == 0
print("ok")
