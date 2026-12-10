"""Tiny concrete/symbolic ARM64 emulator for IL2CPP methods in the Android build.

Runs one method from its start address, following branches with concrete values where known.
Records:
  * stores into `this` (x0 at entry)      -> fields {offset: value}
  * stores into objects returned by calls  -> per-object {offset: value} (arrays, ResultValueEntity, ...)
  * every BL call with its argument registers (x0..x7, s0..s3)

Values: int | float | Obj | Sym | None(unknown)
Unknown-branch policy: cbz/cbnz on unknown -> treat as non-zero; tbz/tbnz on unknown -> treat bit as set;
b.cond on unknown flags -> fall through. Good enough for straight-line data initialisers.
"""
import struct, functools
from capstone import Cs, CS_ARCH_ARM64, CS_MODE_ARM
from capstone import arm64_const as A
from elftools.elf.elffile import ELFFile
import il2cpp_meta as meta

LIB = None  # set by load()
_data = None
_segs = []
_md = None
_relocs = {}
META = None          # il2cpp_metadata.Metadata
PID_FIELD_START = None
STATICS = {}         # static-field key -> value (filled by run_static_ctors)


def load(lib_path):
    global LIB, _data, _segs, _md
    LIB = lib_path
    _data = open(lib_path, "rb").read()
    with open(lib_path, "rb") as f:
        elf = ELFFile(f)
        _segs = [(s["p_vaddr"], s["p_filesz"], s["p_offset"]) for s in elf.iter_segments() if s["p_type"] == "PT_LOAD"]
    _md = Cs(CS_ARCH_ARM64, CS_MODE_ARM)
    _md.detail = True
    from elftools.elf.relocation import RelocationSection
    with open(lib_path, "rb") as f:
        elf = ELFFile(f)
        for sec in elf.iter_sections():
            if isinstance(sec, RelocationSection) and sec.name == ".rela.dyn":
                for r in sec.iter_relocations():
                    if r["r_info_type"] == 1027:  # R_AARCH64_RELATIVE
                        _relocs[r["r_offset"]] = r["r_addend"]


def load_metadata(meta_path, pid_field_start):
    global META, PID_FIELD_START
    import il2cpp_metadata
    META = il2cpp_metadata.Metadata(meta_path)
    PID_FIELD_START = pid_field_start


def blob_for_slot(p, nbytes):
    """p = address of a metadata-usage variable holding a FieldInfo token -> InitializeArray bytes"""
    raw = read(p, 8)
    if raw is None or META is None:
        return None
    dec = META.decode_usage(int.from_bytes(raw, "little"))
    if not dec or dec[0] != 4:
        return None
    ti, fi = META.field_ref(dec[1])
    return META.default_data(PID_FIELD_START + fi, nbytes)


def v2o(va):
    for v, sz, off in _segs:
        if v <= va < v + sz:
            return off + (va - v)
    return None


def read(va, n):
    o = v2o(va)
    return None if o is None else _data[o:o + n]


class Obj:
    _n = 0
    def __init__(self, tag):
        Obj._n += 1
        self.id = Obj._n
        self.tag = tag
        self.mem = {}
        self.sizes = {}
    def __repr__(self):
        return f"Obj#{self.id}({self.tag})"


class Sym:
    __slots__ = ("desc",)
    def __init__(self, desc):
        self.desc = desc
    def __repr__(self):
        return f"Sym({self.desc})"
    def __eq__(self, o):
        return isinstance(o, Sym) and o.desc == self.desc
    def __hash__(self):
        return hash(self.desc)


class Ptr:
    """object + byte offset (from ADD xN, xObj, #imm)."""
    __slots__ = ("obj", "off")
    def __init__(self, obj, off):
        self.obj, self.off = obj, off
    def __repr__(self):
        return f"{self.obj}+{hex(self.off)}"


def _reg_name(r):
    return _md.reg_name(r)


def _canon(name):
    """x/w -> 'x<n>'; s/d/q/v/h/b -> 'v<n>'"""
    if name in ("wzr", "xzr"):
        return "zr"
    if name == "sp" or name == "wsp":
        return "sp"
    if name in ("x29", "fp"):
        return "x29"
    if name in ("x30", "lr"):
        return "x30"
    c = name[0]
    if c in "xw":
        return "x" + name[1:]
    if c in "sdqvhb":
        return "v" + name[1:].split(".")[0]
    return name


def _f32(bits):
    return struct.unpack("<f", struct.pack("<I", bits & 0xFFFFFFFF))[0]


def _bits32(f):
    return struct.unpack("<I", struct.pack("<f", f))[0]


class Emu:
    def __init__(self, start, args=None, fargs=None, max_steps=40000, end=None, record_statics=False):
        self.record_statics = record_statics
        self.sym_objs = False
        self.start = start
        self.r = {f"x{i}": None for i in range(31)}
        self.v = {f"v{i}": None for i in range(32)}
        self.this = Obj("this")
        self.r["x0"] = self.this
        for k, val in (args or {}).items():
            self.r[k] = val
        for k, val in (fargs or {}).items():
            self.v[k] = val
        self.flags = None  # (a, b) of last compare, or None
        self.calls = []
        self.max_steps = max_steps
        starts = meta.sorted_starts()
        import bisect
        i = bisect.bisect_right(starts, start)
        self.end = end or (starts[i] if i < len(starts) else start + 0x4000)
        self.objs = [self.this]
        self.log = []

    # ---- register access ----
    def get(self, op):
        if op.type == A.ARM64_OP_IMM:
            return op.imm
        if op.type == A.ARM64_OP_FP:
            return op.fp
        if op.type == A.ARM64_OP_REG:
            n = _reg_name(op.reg)
            c = _canon(n)
            if c == "zr":
                return 0
            if c.startswith("v"):
                return self.v.get(c)
            val = self.r.get(c)
            if n.startswith("w") and isinstance(val, int):
                return val & 0xFFFFFFFF
            return val
        return None

    def set(self, op, val):
        n = _reg_name(op.reg)
        c = _canon(n)
        if c == "zr":
            return
        if c.startswith("v"):
            self.v[c] = val
        else:
            if n.startswith("w") and isinstance(val, int):
                val &= 0xFFFFFFFF
            self.r[c] = val

    # ---- memory ----
    def addr_of(self, op):
        mem = op.mem
        base = self.r.get(_canon(_reg_name(mem.base))) if mem.base else None
        if mem.base and _canon(_reg_name(mem.base)) == "sp":
            base = Sym("sp")
        disp = mem.disp
        if mem.index:
            idx = self.r.get(_canon(_reg_name(mem.index)))
            if not isinstance(idx, int):
                if isinstance(base, Sym):
                    return Sym((base.desc, "idx"))
                return None
            if isinstance(idx, int):
                if _reg_name(mem.index).startswith("w"):
                    idx &= 0xFFFFFFFF
                    if idx >= 1 << 31:
                        idx -= 1 << 32
                disp += idx << (op.shift.value or 0)
            else:
                return None
        if isinstance(base, int):
            return base + disp
        if isinstance(base, Obj):
            return Ptr(base, disp)
        if isinstance(base, Ptr):
            return Ptr(base.obj, base.off + disp)
        if isinstance(base, Sym):
            return Sym((base.desc, disp))
        return None

    def load(self, addr, size, isfloat=False):
        if isinstance(addr, Ptr):
            v = addr.obj.mem.get(addr.off)
            if v is None:
                if addr.obj is self.this:
                    return Sym((addr.obj.tag, addr.off))
                if self.sym_objs:
                    return Sym((f"obj{addr.obj.id}", addr.off))
                return None
            return v
        if isinstance(addr, int):
            b = read(addr, size)
            if b is None:
                return None
            # rodata (first LOAD segment, R only) -> concrete; writable data -> runtime symbol
            if addr >= _segs[2][0]:
                if size == 8 and addr in _relocs:
                    return _relocs[addr]
                return Sym(("glob", addr))
            if isfloat:
                return struct.unpack("<f", b[:4])[0] if size == 4 else ("d", b)
            if size > 8:
                return ("d", b)
            return int.from_bytes(b, "little")
        if isinstance(addr, Sym):
            if addr.desc in STATICS:
                return STATICS[addr.desc]
            return Sym(("deref", addr.desc))
        return None

    def store(self, addr, val, size):
        if isinstance(addr, Ptr):
            addr.obj.mem[addr.off] = val
            addr.obj.sizes[addr.off] = size
        elif isinstance(addr, Sym):
            if addr.desc == "sp" or (isinstance(addr.desc, tuple) and addr.desc[0] == "sp"):
                return
            self.log.append(("static_store", addr.desc, val))
            if self.record_statics and not isinstance(val, (Sym,)) and val is not None:
                STATICS[addr.desc] = val

    # ---- flags ----
    def cond(self, cc):
        if self.flags is None:
            return None
        a, b = self.flags
        if not (isinstance(a, int) and isinstance(b, int)):
            if cc in (A.ARM64_CC_EQ, A.ARM64_CC_NE) and a is not None and b is not None and type(a) == type(b) and not isinstance(a, int):
                eq = a == b
                return eq if cc == A.ARM64_CC_EQ else not eq
            return None
        sa = a - (1 << 64) if a >= 1 << 63 else a
        sb = b - (1 << 64) if b >= 1 << 63 else b
        return {
            A.ARM64_CC_EQ: a == b, A.ARM64_CC_NE: a != b,
            A.ARM64_CC_HS: a >= b, A.ARM64_CC_LO: a < b,
            A.ARM64_CC_HI: a > b, A.ARM64_CC_LS: a <= b,
            A.ARM64_CC_GE: sa >= sb, A.ARM64_CC_LT: sa < sb,
            A.ARM64_CC_GT: sa > sb, A.ARM64_CC_LE: sa <= sb,
            A.ARM64_CC_MI: sa - sb < 0, A.ARM64_CC_PL: sa - sb >= 0,
        }.get(cc)

    # ---- run ----
    def run(self):
        pc = self.start
        steps = 0
        while steps < self.max_steps:
            steps += 1
            b = read(pc, 4)
            if b is None:
                break
            ins = next(_md.disasm(b, pc), None)
            if ins is None:
                pc += 4
                continue
            nxt = self.step(ins)
            if nxt == "ret":
                break
            pc = nxt if nxt is not None else pc + 4
        return self

    def step(self, ins):
        res = self._step(ins)
        if ins.writeback and ins.mnemonic.startswith(("ldr", "str", "ldp", "stp", "ldur", "stur")):
            ops = ins.operands
            memop = next((o for o in ops if o.type == A.ARM64_OP_MEM), None)
            if memop is not None and memop.mem.base:
                bname = _canon(_reg_name(memop.mem.base))
                if bname != "sp":
                    base = self.r.get(bname)
                    post = ops[-1].imm if ops[-1].type == A.ARM64_OP_IMM else None
                    delta = post if post is not None else memop.mem.disp
                    if isinstance(base, int):
                        self.r[bname] = base + delta
                    elif isinstance(base, Obj):
                        self.r[bname] = Ptr(base, delta)
                    elif isinstance(base, Ptr):
                        self.r[bname] = Ptr(base.obj, base.off + delta)
                    else:
                        self.r[bname] = None
        return res

    def _lanes(self, val, n):
        if isinstance(val, tuple) and val and val[0] == "vec":
            return [val[1] & 0xFFFFFFFF] * n
        if isinstance(val, tuple) and val and val[0] == "d":
            b = val[1].ljust(4 * n, b"\0")
            return [int.from_bytes(b[4 * i:4 * i + 4], "little") for i in range(n)]
        if isinstance(val, float):
            return [_bits32(val)] + [0] * (n - 1)
        if isinstance(val, int):
            return [(val >> (32 * i)) & 0xFFFFFFFF for i in range(n)]
        return None

    def _vec_op(self, ins):
        m = ins.mnemonic; ops = ins.operands
        arr = _reg_name(ops[0].reg)
        txt = ins.op_str
        n = 4 if ".4s" in txt else 2 if ".2s" in txt else None
        if n is None:
            return False
        if m == "dup":
            src = ops[1]
            if src.type == A.ARM64_OP_REG and _reg_name(src.reg)[0] in "wx":
                v = self.get(src)
                lanes = [v & 0xFFFFFFFF] * n if isinstance(v, int) else None
            else:
                l = self._lanes(self.v.get(_canon(_reg_name(src.reg))), 4)
                idx = src.vector_index if src.vector_index >= 0 else 0
                lanes = [l[idx]] * n if l else None
        elif m in ("neg", "not", "mvn"):
            l = self._lanes(self.v.get(_canon(_reg_name(ops[1].reg))), n)
            lanes = [((-x) if m == "neg" else ~x) & 0xFFFFFFFF for x in l] if l else None
        elif m in ("shl", "ushr", "sshr") and ops[2].type == A.ARM64_OP_IMM:
            l = self._lanes(self.v.get(_canon(_reg_name(ops[1].reg))), n)
            k = ops[2].imm
            if l is None:
                lanes = None
            elif m == "shl":
                lanes = [(x << k) & 0xFFFFFFFF for x in l]
            elif m == "ushr":
                lanes = [x >> k for x in l]
            else:
                lanes = [((x - (1 << 32) if x >= 1 << 31 else x) >> k) & 0xFFFFFFFF for x in l]
        elif m in ("mla", "mls"):
            d = self._lanes(self.v.get(_canon(_reg_name(ops[0].reg))), n)
            a = self._lanes(self.v.get(_canon(_reg_name(ops[1].reg))), n)
            b = self._lanes(self.v.get(_canon(_reg_name(ops[2].reg))), n)
            if a and b and d:
                sgn = 1 if m == "mla" else -1
                lanes = [(z + sgn * x * y) & 0xFFFFFFFF for z, x, y in zip(d, a, b)]
            else:
                lanes = None
        elif m in ("ushl", "sshl"):
            a = self._lanes(self.v.get(_canon(_reg_name(ops[1].reg))), n)
            b = self._lanes(self.v.get(_canon(_reg_name(ops[2].reg))), n)
            if a and b:
                lanes = []
                for x, y in zip(a, b):
                    sh = y & 0xFF
                    sh = sh - 256 if sh >= 128 else sh
                    lanes.append(((x << sh) if sh >= 0 else (x >> -sh)) & 0xFFFFFFFF)
            else:
                lanes = None
        elif m in ("add", "sub", "mul"):
            a = self._lanes(self.v.get(_canon(_reg_name(ops[1].reg))), n)
            b = self._lanes(self.v.get(_canon(_reg_name(ops[2].reg))), n)
            if a and b:
                f = {"add": lambda x, y: x + y, "sub": lambda x, y: x - y, "mul": lambda x, y: x * y}[m]
                lanes = [f(x, y) & 0xFFFFFFFF for x, y in zip(a, b)]
            else:
                lanes = None
        else:
            return False
        self.v[_canon(arr)] = ("d", b"".join(x.to_bytes(4, "little") for x in lanes)) if lanes else None
        return True

    def _step(self, ins):
        m = ins.mnemonic
        ops = ins.operands
        g = self.get
        if m in ("ret",):
            return "ret"
        if m == "b":
            t = ops[0].imm
            if not (self.start <= t < self.end) and t in meta.method_map()[0]:
                # tail call to a known method
                self.call(t, tail=True)
                return "ret"
            return t  # in-method jump or linker veneer (erratum-843419 stub) that jumps back
        if m.startswith("b."):
            c = self.cond(ins.cc)
            return ops[0].imm if c else None
        if m in ("cbz", "cbnz"):
            v = g(ops[0])
            zero = (v == 0) if isinstance(v, (int, float)) else False
            take = zero if m == "cbz" else not zero
            return ops[1].imm if take else None
        if m in ("tbz", "tbnz"):
            v = g(ops[0]); bit = ops[1].imm
            isset = bool((v >> bit) & 1) if isinstance(v, int) else True
            take = (not isset) if m == "tbz" else isset
            return ops[2].imm if take else None
        if m == "bl":
            self.call(ops[0].imm)
            return None
        if m == "blr":
            self.call(None)
            return None
        if m == "br":
            t = g(ops[0])
            if isinstance(t, int) and read(t, 4) is not None:
                if t in meta.method_map()[0] and not (self.start <= t < self.end):
                    self.call(t, tail=True)
                    return "ret"
                return t
            return "ret"
        if m in ("mov", "movz", "orr") and len(ops) == 2:
            self.set(ops[0], g(ops[1]) if ops[1].type != A.ARM64_OP_IMM or not ops[1].shift.value else ops[1].imm << ops[1].shift.value)
            return None
        if m == "movz":
            self.set(ops[0], ops[1].imm << (ops[1].shift.value or 0))
            return None
        if m == "movn":
            v = ~(ops[1].imm << (ops[1].shift.value or 0))
            self.set(ops[0], v & ((1 << 64) - 1))
            return None
        if m == "movk":
            old = g(ops[0])
            sh = ops[1].shift.value or 0
            if isinstance(old, int):
                old = (old & ~(0xFFFF << sh)) | (ops[1].imm << sh)
            else:
                old = None
            self.set(ops[0], old)
            return None
        if m == "fmov":
            src = ops[1]
            if src.type == A.ARM64_OP_FP:
                self.set(ops[0], src.fp)
            else:
                v = g(src)
                dn = _reg_name(ops[0].reg); sn = _reg_name(src.reg)
                if dn[0] == "s" and sn[0] == "w" and isinstance(v, int):
                    v = _f32(v)
                elif dn[0] == "w" and sn[0] == "s" and isinstance(v, float):
                    v = _bits32(v)
                self.set(ops[0], v)
            return None
        if m == "mvni":
            imm = ops[1].imm if len(ops) > 1 else 0
            sh = ops[1].shift.value if len(ops) > 1 and ops[1].shift.value else 0
            self.set(ops[0], ("vec", (~(imm << sh)) & 0xFFFFFFFF))
            return None
        if m == "movi":
            # movi vN.2s, #imm  -> two equal ints ; movi dN, #0 -> 0
            imm = ops[1].imm if len(ops) > 1 else 0
            self.set(ops[0], ("vec", imm) if imm else 0.0)
            return None
        if m == "adrp" or m == "adr":
            self.set(ops[0], ops[1].imm)
            return None
        if m in ("dup", "neg", "not", "mvn", "add", "sub", "mul", "shl", "ushr", "sshr", "ushl", "sshl", "mla", "mls") and ops and ops[0].type == A.ARM64_OP_REG and _reg_name(ops[0].reg).startswith("v"):
            if self._vec_op(ins):
                return None
            self.set(ops[0], None)
            return None
        if m in ("add", "sub", "adds", "subs") and len(ops) >= 3:
            a, b2 = g(ops[1]), g(ops[2])
            if ops[2].type == A.ARM64_OP_IMM and ops[2].shift.value:
                b2 = ops[2].imm << ops[2].shift.value
            elif ops[2].type == A.ARM64_OP_REG and isinstance(b2, int):
                ext = ops[2].ext
                if ext == A.ARM64_EXT_SXTW:
                    b2 &= 0xFFFFFFFF
                    if b2 >= 1 << 31:
                        b2 -= 1 << 32
                elif ext == A.ARM64_EXT_UXTW:
                    b2 &= 0xFFFFFFFF
                elif ext == A.ARM64_EXT_SXTB:
                    b2 &= 0xFF; b2 = b2 - 256 if b2 >= 128 else b2
                elif ext == A.ARM64_EXT_UXTB:
                    b2 &= 0xFF
                elif ext == A.ARM64_EXT_SXTH:
                    b2 &= 0xFFFF; b2 = b2 - 65536 if b2 >= 32768 else b2
                elif ext == A.ARM64_EXT_UXTH:
                    b2 &= 0xFFFF
                sh = ops[2].shift
                if sh.value:
                    if sh.type == A.ARM64_SFT_LSL:
                        b2 = b2 << sh.value
                    elif sh.type == A.ARM64_SFT_LSR:
                        b2 = (b2 & ((1 << 64) - 1)) >> sh.value
                    elif sh.type == A.ARM64_SFT_ASR:
                        b2 = b2 >> sh.value
            res = None
            sign = 1 if m.startswith("add") else -1
            if isinstance(a, int) and isinstance(b2, int):
                res = (a + sign * b2) & ((1 << 64) - 1)
            elif isinstance(a, Obj) and isinstance(b2, int):
                res = Ptr(a, sign * b2)
            elif isinstance(a, Ptr) and isinstance(b2, int):
                res = Ptr(a.obj, a.off + sign * b2)
            elif isinstance(a, Sym) and not isinstance(b2, int) and m in ("add", "sub"):
                res = Sym((a.desc, "idx"))
            if m in ("subs", "adds"):
                self.flags = (a, b2 if m == "subs" else None)
            self.set(ops[0], res)
            return None
        if m in ("cmp", "cmn"):
            a, b2 = g(ops[0]), g(ops[1])
            if m == "cmn" and isinstance(b2, int):
                b2 = (-b2) & ((1 << 64) - 1)
            self.flags = (a, b2)
            return None
        if m in ("tst", "ands"):
            a, b2 = g(ops[-2]), g(ops[-1])
            r = (a & b2) if isinstance(a, int) and isinstance(b2, int) else None
            self.flags = (r, 0) if r is not None else None
            if m == "ands":
                self.set(ops[0], r)
            return None
        if m in ("csel", "csinc", "cset", "csetm", "cinc", "csneg", "csinv"):
            c = self.cond(ins.cc)
            if m == "cset":
                self.set(ops[0], None if c is None else int(c))
            elif m == "csel" and c is not None:
                self.set(ops[0], g(ops[1]) if c else g(ops[2]))
            elif m == "csinc" and c is not None:
                b2 = g(ops[2])
                self.set(ops[0], g(ops[1]) if c else (b2 + 1 if isinstance(b2, int) else None))
            else:
                self.set(ops[0], None)
            return None
        if m.startswith("ldr") or m.startswith("ldur") or m == "ldrsw":
            dst = ops[0]
            if ops[1].type == A.ARM64_OP_IMM:  # literal
                addr = ops[1].imm
            else:
                addr = self.addr_of(ops[1])
            dn = _reg_name(dst.reg)
            size = {"x": 8, "w": 4, "s": 4, "d": 8, "q": 16, "h": 2, "b": 1}.get(dn[0], 8)
            sign = False
            if m in ("ldrb", "ldurb", "ldrsb", "ldursb"):
                size = 1; sign = m in ("ldrsb", "ldursb")
            elif m in ("ldrh", "ldurh", "ldrsh", "ldursh"):
                size = 2; sign = m in ("ldrsh", "ldursh")
            elif m in ("ldrsw", "ldursw"):
                size = 4; sign = True
            val = self.load(addr, size, isfloat=dn[0] in "sdq")
            if dn[0] == "s" and isinstance(val, int) and isinstance(addr, Ptr):
                val = _f32(val)
            if sign and isinstance(val, int):
                bits = 8 * size
                if val >= 1 << (bits - 1):
                    val -= 1 << bits
                val &= (1 << 64) - 1
            self.set(dst, val)
            # writeback
            if len(ops) > 2 or ins.writeback:
                pass
            return None
        if m.startswith("ldp"):
            addr = self.addr_of(ops[2]) if len(ops) > 2 and ops[2].type == A.ARM64_OP_MEM else None
            n0 = _reg_name(ops[0].reg); sz = {"x": 8, "w": 4, "s": 4, "d": 8, "q": 16}.get(n0[0], 8)
            for i in (0, 1):
                a = None
                if isinstance(addr, Ptr):
                    a = Ptr(addr.obj, addr.off + i * sz)
                elif isinstance(addr, int):
                    a = addr + i * sz
                self.set(ops[i], self.load(a, sz, n0[0] in "sdq") if a is not None else None)
            return None
        if m.startswith("str") or m.startswith("stur"):
            src = ops[0]
            addr = self.addr_of(ops[1])
            sn = _reg_name(src.reg)
            val = g(src)
            size = {"x": 8, "w": 4, "s": 4, "d": 8, "q": 16}.get(sn[0], 8)
            if m in ("strb", "sturb"):
                size = 1
                val = val & 0xFF if isinstance(val, int) else val
            elif m in ("strh", "sturh"):
                size = 2
            if isinstance(addr, (Ptr, Sym)) and self.store_wide(addr, val, size, sn):
                return None
            self.store(addr, val, size)
            return None
        if m.startswith("stp"):
            addr = self.addr_of(ops[2]) if len(ops) > 2 and ops[2].type == A.ARM64_OP_MEM else None
            n0 = _reg_name(ops[0].reg); sz = {"x": 8, "w": 4, "s": 4, "d": 8, "q": 16}.get(n0[0], 8)
            if isinstance(addr, Sym) and isinstance(addr.desc, tuple) and len(addr.desc) == 2 and isinstance(addr.desc[1], int) and addr.desc[0] != "sp":
                for i in (0, 1):
                    p = Sym((addr.desc[0], addr.desc[1] + i * sz))
                    if not self.store_wide(p, g(ops[i]), sz, _reg_name(ops[i].reg)):
                        self.store(p, g(ops[i]), sz)
            if isinstance(addr, Ptr):
                for i in (0, 1):
                    p = Ptr(addr.obj, addr.off + i * sz)
                    if not self.store_wide(p, g(ops[i]), sz, _reg_name(ops[i].reg)):
                        self.store(p, g(ops[i]), sz)
            return None
        if m in ("scvtf", "ucvtf"):
            v = g(ops[1])
            if isinstance(v, float) and _reg_name(ops[1].reg)[0] == "s":
                v = _bits32(v)
                if m == "scvtf" and v >= 1 << 31:
                    v -= 1 << 32
            elif isinstance(v, int) and m == "scvtf" and _reg_name(ops[1].reg)[0] == "w" and v >= 1 << 31:
                v -= 1 << 32
            self.set(ops[0], float(v) if isinstance(v, int) else None)
            return None
        if m in ("fmul", "fadd", "fsub", "fdiv"):
            a, b2 = g(ops[1]), g(ops[2])
            if isinstance(a, float) and isinstance(b2, float):
                self.set(ops[0], {"fmul": a * b2, "fadd": a + b2, "fsub": a - b2, "fdiv": a / b2 if b2 else None}[m])
            else:
                self.set(ops[0], None)
            return None
        if m in ("lsl", "lsr", "asr") and len(ops) == 3:
            a, b2 = g(ops[1]), g(ops[2])
            if isinstance(a, int) and isinstance(b2, int):
                self.set(ops[0], (a << b2) if m == "lsl" else (a >> b2))
            else:
                self.set(ops[0], None)
            return None
        if m in ("ubfx", "sbfx", "and", "eor", "orr", "mul", "madd", "msub", "neg", "sxtw", "uxtw", "ubfiz", "bfi", "bfxil"):
            if m == "and" and len(ops) == 3:
                a, b2 = g(ops[1]), g(ops[2])
                self.set(ops[0], a & b2 if isinstance(a, int) and isinstance(b2, int) else None)
            elif m == "orr" and len(ops) == 3:
                a, b2 = g(ops[1]), g(ops[2])
                self.set(ops[0], a | b2 if isinstance(a, int) and isinstance(b2, int) else None)
            elif m == "mul":
                a, b2 = g(ops[1]), g(ops[2])
                self.set(ops[0], a * b2 if isinstance(a, int) and isinstance(b2, int) else None)
            elif m in ("sxtw", "uxtw"):
                self.set(ops[0], g(ops[1]))
            elif ops and ops[0].type == A.ARM64_OP_REG:
                self.set(ops[0], None)
            return None
        # unknown instruction: clobber destination if it is a register write
        if ops and ops[0].type == A.ARM64_OP_REG and not m.startswith(("st", "cmp", "tst", "prfm", "dmb", "nop", "hint")):
            self.set(ops[0], None)
        return None

    def store_wide(self, addr, val, size, regname):
        """split 8/16-byte stores of known data into 4-byte slots. returns True if handled."""
        if size < 8:
            return False
        if isinstance(addr, Sym):
            if not (isinstance(addr.desc, tuple) and len(addr.desc) == 2 and isinstance(addr.desc[1], int)) or addr.desc[0] == "sp":
                return True
            base, disp = addr.desc
            raw = self._raw(val, size, regname)
            if raw is None:
                return False
            if self.record_statics:
                for i in range(0, len(raw), 4):
                    STATICS[(base, disp + i)] = int.from_bytes(raw[i:i + 4], "little")
            return True
        raw = None
        if isinstance(val, tuple) and val and val[0] == "vec":
            k = val[1]
            raw = b"".join((int(k) & 0xFFFFFFFF).to_bytes(4, "little") for _ in range(size // 4))
        elif isinstance(val, tuple) and val and val[0] == "d":
            raw = val[1]
        elif isinstance(val, int):
            raw = (val & ((1 << (8 * size)) - 1)).to_bytes(size, "little")
        elif isinstance(val, float) and regname[0] == "d":
            raw = struct.pack("<d", val)
        elif val is None and regname[0] in "dq":
            for i in range(0, size, 4):
                addr.obj.mem.pop(addr.off + i, None)
            return True
        if raw is None:
            return False
        for i in range(0, len(raw), 4):
            addr.obj.mem[addr.off + i] = int.from_bytes(raw[i:i + 4], "little")
            addr.obj.sizes[addr.off + i] = 4
        return True

    def _raw(self, val, size, regname):
        if isinstance(val, tuple) and val and val[0] == "vec":
            return b"".join((int(val[1]) & 0xFFFFFFFF).to_bytes(4, "little") for _ in range(size // 4))
        if isinstance(val, tuple) and val and val[0] == "d":
            return val[1]
        if isinstance(val, int):
            return (val & ((1 << (8 * size)) - 1)).to_bytes(size, "little")
        if isinstance(val, float) and regname[0] == "d":
            return struct.pack("<d", val)
        return None

    def call(self, target, tail=False):
        name = meta.method_map()[0].get(target, hex(target) if target else "indirect")
        args = [self.r.get(f"x{i}") for i in range(8)]
        fargs = [self.v.get(f"v{i}") for i in range(4)]
        rec = {"target": name, "addr": target, "args": args, "fargs": fargs}
        self.calls.append(rec)
        ret = Obj(name)
        self.objs.append(ret)
        rec["ret"] = ret
        if target == 0x1bcd758 and isinstance(args[1], int):      # il2cpp array_new(klass, length)
            ret.length = args[1]
        if name.endswith("RuntimeHelpers::InitializeArray") and isinstance(args[0], Obj):
            arr = args[0]; n = getattr(arr, "length", 0)
            slot = args[1].desc[1] if isinstance(args[1], Sym) and args[1].desc[0] == "glob" else None
            blob = blob_for_slot(slot, 4 * n) if slot and n else None
            if blob:
                for i in range(n):
                    arr.mem[0x20 + 4 * i] = int.from_bytes(blob[4 * i:4 * i + 4], "little")
        # caller-saved regs clobbered
        for i in range(1, 19):
            self.r[f"x{i}"] = None
        for i in range(0, 8):
            self.v[f"v{i}"] = None
        self.r["x0"] = ret
        self.flags = None


def run_static_ctors(type_prefixes=("GordianQuest.", "")):
    """Emulate every .cctor once so static readonly constants are known to later runs."""
    n = 0
    for typ, ms in meta.method_map()[1].items():
        for name, sig, addr in ms:
            if name == ".cctor" and (typ.startswith("GordianQuest.") or "." not in typ):
                try:
                    Emu(addr, max_steps=60000, record_statics=True).run(); n += 1
                except Exception:
                    pass
    return n


def run_method(typ, name, args=None, fargs=None, nparams=None):
    addr = meta.find_method(typ, name, nparams)
    if addr is None:
        return None
    return Emu(addr, args=args, fargs=fargs).run()
