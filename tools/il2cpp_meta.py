"""Helpers to read Cpp2IL outputs (ISIL dump headers + diffable-cs) for the Android IL2CPP build.

- method_map(): {vaddr: "Namespace.Type::Signature"} and per-type method lists, from the ISIL dump.
  (The ISIL *bodies* from Cpp2IL 2022.1-pre21 are misaligned by 0x4000 on this binary; only the
  method start addresses are trusted. Bodies are re-disassembled with capstone in il2cpp_emu.py.)
- class_fields(): instance field offsets per class (inheritance resolved) from diffable-cs.
- enums(): {EnumName: {value: name}} from diffable-cs.
"""
import os, re, json, functools

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extract", "android")
ISIL = os.path.join(ROOT, "isil", "IsilDump")
CS = os.path.join(ROOT, "cs", "DiffableCs")
CACHE = os.path.join(ROOT, "meta_cache.json")


def _scan_isil():
    methods = {}       # addr -> full name
    by_type = {}       # type -> [(name, sig, addr)]
    for dp, _, fns in os.walk(ISIL):
        for fn in fns:
            if not fn.endswith(".txt"):
                continue
            typ = None; sig = None; want = False
            with open(os.path.join(dp, fn), encoding="utf-8", errors="replace") as f:
                for line in f:
                    if line.startswith("Type: "):
                        typ = line[6:].strip()
                    elif line.startswith("Method: "):
                        sig = line[8:].strip(); want = True
                    elif want and line.startswith("\t0x"):
                        addr = int(line.split()[0], 16)
                        m = re.search(r"\s([^\s(]+)\(", sig)
                        name = m.group(1) if m else sig
                        methods[addr] = f"{typ}::{name}"
                        by_type.setdefault(typ, []).append((name, sig, addr))
                        want = False
    return methods, by_type


@functools.lru_cache(None)
def method_map():
    if os.path.exists(CACHE):
        d = json.load(open(CACHE))
        return {int(k): v for k, v in d["methods"].items()}, {k: [tuple(x) for x in v] for k, v in d["by_type"].items()}
    methods, by_type = _scan_isil()
    json.dump({"methods": methods, "by_type": by_type}, open(CACHE, "w"))
    return methods, by_type


@functools.lru_cache(None)
def sorted_starts():
    return sorted(method_map()[0].keys())


_FIELD = re.compile(r"^\s*(?:public|private|protected|internal)\s+(?:readonly\s+)?([\w.<>\[\], ]+?)\s+([A-Za-z_<>][\w<>]*)\s*;\s*//Field offset: 0x([0-9A-Fa-f]+)")
_CLASS = re.compile(r"^(?:public |internal |private )?(?:abstract |sealed |static )*(?:class|struct) (\w+)(?:\s*:\s*([\w.]+))?")


@functools.lru_cache(None)
def _cs_index():
    """{class_name: (base, {offset: field})} for top-level classes in Assembly-CSharp."""
    idx = {}
    asm = os.path.join(CS, "Assembly-CSharp")
    for dp, _, fns in os.walk(asm):
        for fn in fns:
            if not fn.endswith(".cs"):
                continue
            cls = base = None; fields = {}; types = {}; depth = 0
            for line in open(os.path.join(dp, fn), encoding="utf-8", errors="replace"):
                if cls is None:
                    m = _CLASS.match(line)
                    if m:
                        cls, base = m.group(1), m.group(2)
                    continue
                if line.startswith("\t") and not line.startswith("\t\t") and " static " not in line and "const " not in line:
                    m = _FIELD.match(line)
                    if m:
                        fields[int(m.group(3), 16)] = m.group(2)
                        types[m.group(2)] = m.group(1)
            if cls:
                idx[cls] = (base.split(".")[-1] if base else None, fields, types)
    return idx


@functools.lru_cache(None)
def class_fields(cls):
    idx = _cs_index()
    out = {}
    chain = []
    c = cls
    while c and c in idx and c not in chain:
        chain.append(c)
        c = idx[c][0]
    for c in reversed(chain):
        out.update(idx[c][1])
    return out


@functools.lru_cache(None)
def field_types(cls):
    idx = _cs_index(); out = {}; c = cls; seen = []
    while c and c in idx and c not in seen:
        seen.append(c); c = idx[c][0]
    for c in reversed(seen):
        out.update(idx[c][2])
    return out


_SFIELD = re.compile(r"^\s*(?:public|private|protected|internal)\s+static\s+(?:readonly\s+)?([\w.<>\[\], ]+?)\s+([A-Za-z_<>][\w<>]*)\s*;\s*//Field offset: 0x([0-9A-Fa-f]+)")


@functools.lru_cache(None)
def static_fields(cls):
    """{offset: (name, type)} for static fields of a top-level Assembly-CSharp class."""
    for dp, _, fns in os.walk(os.path.join(CS, "Assembly-CSharp")):
        if cls + ".cs" in fns:
            out = {}
            for line in open(os.path.join(dp, cls + ".cs"), encoding="utf-8", errors="replace"):
                if line.startswith("\t") and not line.startswith("\t\t"):
                    m = _SFIELD.match(line)
                    if m:
                        out[int(m.group(3), 16)] = (m.group(2), m.group(1))
            return out
    return {}


def base_of(cls):
    return _cs_index().get(cls, (None,))[0]


_ENUM_MEMBER = re.compile(r"^\s*(\w+) = (-?\d+),?\s*$")


@functools.lru_cache(None)
def _nested_enums():
    out = {}
    for dp, _, fns in os.walk(os.path.join(CS, "Assembly-CSharp")):
        for fn in fns:
            cur = None
            for line in open(os.path.join(dp, fn), encoding="utf-8", errors="replace"):
                m = re.match(r"^\t+(?:public |internal |private |protected )*enum (\w+)", line)
                if m:
                    cur = m.group(1); out.setdefault(cur, {}); continue
                if cur:
                    if line.strip().startswith("}"):
                        cur = None; continue
                    m = _ENUM_MEMBER.match(line)
                    if m:
                        out[cur][int(m.group(2))] = m.group(1)
    return out


@functools.lru_cache(None)
def enum(name):
    name = name.split(".")[-1]
    nested = _nested_enums().get(name)
    for dp, _, fns in os.walk(os.path.join(CS, "Assembly-CSharp")):
        if name + ".cs" in fns:
            vals = {}
            for line in open(os.path.join(dp, name + ".cs"), encoding="utf-8"):
                m = _ENUM_MEMBER.match(line)
                if m:
                    vals[int(m.group(2))] = m.group(1)
            return vals
    return nested or {}


def find_method(typ, name, nparams=None):
    for n, sig, addr in method_map()[1].get(typ, []):
        if n == name and (nparams is None or sig.count(",") + (0 if "()" in sig else 1) == nparams):
            return addr
    return None


if __name__ == "__main__":
    m, bt = method_map()
    print("methods:", len(m), "types:", len(bt))
    print(hex(find_method("GordianQuest.Card_KeenStrike", "Init")))
    f = class_fields("Card_KeenStrike")
    print(len(f), f.get(0x100), f.get(0x14C), f.get(0x128))
    print(list(enum("EffectTypeInfo").items())[:5])
