import sys, UnityPy
env = UnityPy.load(sys.argv[1])
pat = sys.argv[2].lower()
for obj in env.objects:
    if obj.type.name != "MonoBehaviour": continue
    try:
        mb = obj.read(check_read=False); cls = mb.m_Script.read().m_ClassName
    except Exception: continue
    if pat in cls.lower() or pat in (mb.m_Name or "").lower():
        print(obj.assets_file.name, obj.path_id, cls, repr(mb.m_Name), obj.byte_size)
