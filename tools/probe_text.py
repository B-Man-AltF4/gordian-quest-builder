import sys, UnityPy
env = UnityPy.load(sys.argv[1] + "/GordianQuest_Data")
rows=[]
for obj in env.objects:
    if obj.type.name == "TextAsset":
        t = obj.read()
        data = t.m_Script
        if isinstance(data, str): data = data.encode("utf-8","surrogateescape")
        (not t.m_Name.endswith((".skel",".atlas"))) and data[:2]!=b"{\"" and rows.append((len(data), t.m_Name, data[:90]))
rows.sort(reverse=True)
for n, name, head in rows[:70]: print(f"{n:9d} {name:45s} {head!r}")
print("total", len(rows))
