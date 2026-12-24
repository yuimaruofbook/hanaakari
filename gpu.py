"""Holds the NVIDIA engine of fermion-research 0.3.25 to the GPU memory it really needs.

Left alone it keeps a copy of every conversation on the GPU (up to 2 GB), and PyTorch hoards the blocks it freed: reading
70K tokens needed 3.3 GB, held 9.1 GB and stalled. Everything here was measured on an RTX 5060 Ti.
"""
import copy
import ctypes
import gc
import os
import sys
from collections import OrderedDict

import torch

MB = 1 << 20


def trim_memory():
    """Hand main memory that is not in use back to Windows; what is needed again comes back by itself."""
    if sys.platform == "win32":
        k32 = ctypes.WinDLL("kernel32")
        k32.GetCurrentProcess.restype = ctypes.c_void_p
        ctypes.WinDLL("psapi").EmptyWorkingSet(ctypes.c_void_p(k32.GetCurrentProcess()))


def _moved(value, device):
    """A copy of nested engine state with its tensors on `device`."""
    if isinstance(value, torch.Tensor):
        return value.to(device, copy=True)
    if isinstance(value, (list, tuple)):
        return type(value)(_moved(v, device) for v in value)
    if isinstance(value, dict):
        return {k: _moved(v, device) for k, v in value.items()}
    if hasattr(value, "__dict__"):
        twin = copy.copy(value)
        vars(twin).update(_moved(vars(value), device))
        return twin
    return value


def _size(value):
    if isinstance(value, torch.Tensor):
        return value.nbytes
    if isinstance(value, (list, tuple)):
        return sum(map(_size, value))
    return _size(list(vars(value).values())) if hasattr(value, "__dict__") else 0


class RamCache:
    """Wraps the engine's TenantPrefixCache: it still makes the copies of what was read, but they wait in main memory.

    They are needed when a conversation does not continue exactly where the live cache ends, for example because its last
    answer splits into other tokens when it is read back. Without them the whole conversation would be read again."""

    def __init__(self, engine_cache, device="cuda", max_bytes=400 * MB):
        self.engine_cache, self.device, self.max_bytes, self.copies = engine_cache, device, max_bytes, OrderedDict()

    def put(self, adapter, sha, tokens, cache, logits):
        self.engine_cache.put(adapter, sha, tokens, cache, logits)
        made = list(self.engine_cache._entries.values())
        self.engine_cache._entries.clear()
        self.engine_cache.cur_bytes = 0
        for _, cache, logits in made:
            key = (adapter, sha, tuple(tokens))
            self.copies.pop(key, None)
            self.copies[key] = _moved((cache, logits), "cpu")
        while len(self.copies) > 1 and sum(map(_size, self.copies.values())) > self.max_bytes:
            self.copies.popitem(last=False)

    def lookup_longest(self, adapter, sha, tokens):
        fits = [k for k in self.copies if k[:2] == (adapter, sha) and k[2] == tuple(tokens[:len(k[2])])]
        if not fits:
            return 0, None, None
        key = max(fits, key=lambda k: len(k[2]))
        self.copies.move_to_end(key)
        return len(key[2]), *_moved(self.copies[key], self.device)

    @property
    def cur_bytes(self):
        return 0

    @cur_bytes.setter
    def cur_bytes(self, _):
        """The engine sets this to 0 when it ran out of memory, before it tries again: then it reads without a copy."""
        self.copies.clear()

    def clear_adapter(self, adapter):
        for key in [k for k in self.copies if k[0] == adapter]:
            del self.copies[key]


def memory():
    """Free and used bytes on the GPU, counting all programs. On Windows PyTorch only sees the use of its own process."""
    class Memory(ctypes.Structure):
        _fields_ = [("total", ctypes.c_ulonglong), ("free", ctypes.c_ulonglong), ("used", ctypes.c_ulonglong)]

    nvml = ctypes.CDLL("nvml.dll" if sys.platform == "win32" else "libnvidia-ml.so.1")  # part of the driver
    device, found = ctypes.c_void_p(), Memory()
    uuid = f"GPU-{torch.cuda.get_device_properties(0).uuid}".encode()
    failed = (nvml.nvmlInit_v2() or nvml.nvmlDeviceGetHandleByUUID(uuid, ctypes.byref(device))
              or nvml.nvmlDeviceGetMemoryInfo(device, ctypes.byref(found)))
    if failed:
        raise OSError(f"NVML error {failed}")
    return found.free, found.used


def sleep_while_waiting():
    """CUDA waits for the GPU in a busy loop, which kept one processor core at 95% during every answer. Asleep it takes
    a quarter of that, at the same speed. Only possible before the GPU is first used."""
    cuda = ctypes.CDLL("nvcuda.dll" if sys.platform == "win32" else "libcuda.so.1")  # part of the driver
    device, blocking_sync = ctypes.c_int(), 4
    if cuda.cuInit(0) or cuda.cuDeviceGet(ctypes.byref(device), 0) or cuda.cuDevicePrimaryCtxSetFlags_v2(device, blocking_sync):
        print("the processor will be busy while it waits for the GPU")


# For contexts up to so many tokens: MB for reading a text and for putting a copy back, tokens read at a time, attention
# scores computed at a time. Tested with a full context each. Smaller blocks lower the peak only for the short contexts;
# at 131K they take minutes. With 700 MB at 32K, 1100 at 64K or 1650 at 131K a copy no longer fits.
LIMITS = [(16384, (700, 512, 16_000_000)), (32768, (900, 512, 16_000_000)),
          (65536, (1350, 1024, 16_000_000)), (float("inf"), (2050, 1024, 96_000_000))]


class Limits:
    def __init__(self, runtime, tokens):
        """`runtime` is the module fermion._neutrino2.runtime, `tokens` the context size. Call before the model loads."""
        sleep_while_waiting()
        work, self.block, scores = next(limits for size, limits in LIMITS if tokens <= size)
        self.work = work * MB
        self.free_at_start = 0
        automatic = runtime._set_attention_budget

        def budget(scale=1.0):  # after an out-of-memory error the engine tries again with a smaller scale
            automatic(scale)
            os.environ["N2_ATTN_ELEMS"] = str(min(int(os.environ["N2_ATTN_ELEMS"]), int(scores * scale)))
        runtime._set_attention_budget = budget

    def loaded(self, engine):
        engine._pf_block = self.block
        engine.model.prefix_cache = RamCache(engine.model.prefix_cache)
        limit = torch.cuda.memory_allocated() + self.work  # at the limit PyTorch reuses its freed blocks before it fails
        torch.cuda.set_per_process_memory_fraction(min(1.0, limit / torch.cuda.get_device_properties(0).total_memory))
        self.rest()
        try:
            self.free_at_start = memory()[0]
        except (OSError, AttributeError):  # no NVML: then the model just stays loaded
            return
        from fermion._neutrino2 import server
        status = server._gpu_status  # it counts about 1 GB that Windows sets aside
        server._gpu_status = lambda eng: {**status(eng), "gpu_memory_used_gb": round(memory()[1] / 2**30, 2)}

    def rest(self):
        """After loading and after every answer. Loading leaves over 1 GB behind in main memory."""
        gc.collect()
        torch.cuda.empty_cache()
        trim_memory()

    def wanted_by_others(self):
        """True when other programs have taken most of the memory that was free after loading."""
        if not self.free_at_start:
            return False
        free = memory()[0]
        return free < 1024 * MB and free < self.free_at_start / 2
