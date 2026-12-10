import sys, collections, UnityPy
from UnityPy.helpers import TypeTreeHelper
root = sys.argv[1]
env = UnityPy.load(root + "/GordianQuest_Data")
# Use the game's managed DLLs to build typetrees for MonoBehaviours
try:
    from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator
    gen = TypeTreeGenerator("2021.3.6f1"); gen.load_local_game(root + "/GordianQuest_Data") if hasattr(gen,'load_local_game') else gen.load_local_dll_folder(root + "/GordianQuest_Data/Managed")
    env.typetree_generator = gen
    print("typetree generator ok")
except Exception as e:
    print("typetree gen failed:", e)
counts = collections.Counter(); names = collections.defaultdict(list)
for obj in env.objects:
    if obj.type.name != "MonoBehaviour": continue
    try:
        mb = obj.read(check_read=False)
        script = mb.m_Script.read().m_ClassName
    except Exception as e:
        continue
    counts[script] += 1
    if len(names[script]) < 4: names[script].append(getattr(mb, "m_Name", ""))
for k, v in counts.most_common():
    if v >= 5 and not k.startswith(("Text","Image","Button","Canvas","Layout","Content","Scroll","Rect","Mask","Toggle","Graphic","Outline","Shadow","Event","Horizontal","Vertical","Grid","Aspect")):
        print(f"{v:6d} {k:40s} {names[k]}")
