"""Extract English terms from the I2Languages localization asset (raw parse; typetree gen fails on it).
usage: extract_i2.py <unity file or data dir containing I2Languages> <out.json>
Layout per term: string Term; int TermType; string[] Languages; byte[] Flags; string[] Languages_Touch.
English is language index 0."""
import sys, json, struct, UnityPy
src, out = sys.argv[1], sys.argv[2]
env = UnityPy.load(src)
raw = None
for obj in env.objects:
    if obj.type.name != "MonoBehaviour": continue
    try:
        if obj.read(check_read=False).m_Name == "I2Languages": raw = obj.get_raw_data(); break
    except Exception: pass
assert raw, "I2Languages not found"
p = 0
def u32():
    global p; v = struct.unpack_from("<i", raw, p)[0]; p += 4; return v
def s():
    global p; n = u32(); v = raw[p:p+n].decode("utf-8", "replace"); p += n; p = (p + 3) & ~3; return v
# m_GameObject(12) m_Enabled(4) m_Script(12) m_Name
p = 28; name = s()
# skip mSource header bools/ints until the term count followed by a plausible first term
while True:
    n = struct.unpack_from("<i", raw, p)[0]; ln = struct.unpack_from("<i", raw, p+4)[0]
    if 1000 < n < 100000 and 0 < ln < 200 and b"/" in raw[p+8:p+8+ln]: break
    p += 4
count = u32(); terms = {}
for _ in range(count):
    term = s(); ttype = u32()
    langs = [s() for _ in range(u32())]
    nf = u32(); p += nf; p = (p + 3) & ~3
    for _ in range(u32()): s()
    terms[term] = langs[0] if langs else ""
print(name, "terms:", len(terms), "end offset", p, "/", len(raw))
json.dump(terms, open(out, "w"), ensure_ascii=False, indent=0, sort_keys=True)
