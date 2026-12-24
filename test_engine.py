"""Checks the memory handling of the engine without a GPU or a model. Run it with the Python in .venv."""
import torch

import gpu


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
