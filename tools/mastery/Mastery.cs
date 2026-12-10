// Runs the game's own mastery logic (PC Assembly-CSharp.dll) for every card and prints JSON:
// { "CardId": { "native": [modifier names], "opts": [modifier names, in game order], "eff": { "Opt": { "field": [before, after] } }, "err": "..." } }
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Text;
using GordianQuest;

class Program
{
    static string J(string s) => "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";

    // numeric fields that describe what a card does (values, costs, hits); compared before/after a modifier
    static Dictionary<string, double> Snapshot(SkillEntity s)
    {
        var d = new Dictionary<string, double>();
        for (Type t = s.GetType(); t != null && t != typeof(object); t = t.BaseType)
        {
            foreach (var f in t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
            {
                if (f.Name.StartsWith("mastered") || f.Name.Contains("AI") || f.Name.Contains("<")) continue;
                object v;
                try { v = f.GetValue(s); } catch { continue; }
                if (v is int i) d[f.Name] = i;
                else if (v is float fl) d[f.Name] = fl;
                else if (v is bool b) d[f.Name] = b ? 1 : 0;
            }
        }
        return d;
    }

    static void Main()
    {
        var sb = new StringBuilder("{\n");
        bool first = true;
        int ok = 0, fail = 0;
        foreach (CardId id in Enum.GetValues(typeof(CardId)))
        {
            string err = null;
            List<string> native = new List<string>(), opts = new List<string>();
            var eff = new Dictionary<string, Dictionary<string, double[]>>();
            try
            {
                SkillEntity s = CardFactory.Create(id);
                if (s == null) continue;
                native = (s.modifiers ?? new List<SkillModifierId>()).Select(m => m.ToString()).ToList();
                var list = CardMasteringView.GetMasteryList(s);
                opts = list.Select(m => m.ToString()).ToList();
                foreach (var m in list.Take(2))
                {
                    try
                    {
                        SkillEntity a = CardFactory.Create(id);
                        a.ResetToNativeModifiers(); a.ApplyModifiers();
                        var before = Snapshot(a);
                        SkillEntity b = CardFactory.Create(id);
                        b.ResetToNativeModifiers(); b.AddModifier(m); b.ApplyModifiers();
                        var after = Snapshot(b);
                        var ch = new Dictionary<string, double[]>();
                        foreach (var kv in after)
                            if (before.TryGetValue(kv.Key, out var bv) && Math.Abs(bv - kv.Value) > 1e-6) ch[kv.Key] = new[] { bv, kv.Value };
                        eff[m.ToString()] = ch;
                    }
                    catch (Exception e) { eff[m.ToString()] = new Dictionary<string, double[]> { { "_err:" + e.GetType().Name, new double[0] } }; }
                }
                ok++;
            }
            catch (Exception e) { err = e.GetType().Name + ": " + e.Message.Split('\n')[0]; fail++; }
            if (!first) sb.Append(",\n");
            first = false;
            sb.Append(J(id.ToString())).Append(": {\"native\": [").Append(string.Join(",", native.Select(J))).Append("], \"opts\": [")
              .Append(string.Join(",", opts.Select(J))).Append("], \"eff\": {");
            sb.Append(string.Join(",", eff.Select(kv => J(kv.Key) + ": {" + string.Join(",", kv.Value.Select(f =>
                J(f.Key) + ": [" + string.Join(",", f.Value.Select(x => x.ToString(CultureInfo.InvariantCulture))) + "]")) + "}")));
            sb.Append("}");
            if (err != null) sb.Append(", \"err\": ").Append(J(err));
            sb.Append("}");
        }
        sb.Append("\n}\n");
        Console.Out.Write(sb.ToString());
        Console.Error.WriteLine($"ok {ok} fail {fail}");
    }
}
