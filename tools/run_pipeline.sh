#!/usr/bin/env bash
# Rebuild web/data/*.json from the Android XAPK (source of truth).
# usage: tools/run_pipeline.sh [path/to/game.xapk] [work_dir]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
XAPK="${1:-$ROOT/Gordian+Quest_1.0.1_APKPure.xapk}"
WORK="${2:-$ROOT/extract/android/unpacked}"
py() { "$ROOT/tools/.venv/bin/python" -I "$@"; }

echo "== 1. unpack $XAPK -> $WORK"
if [ ! -f "$WORK/lib/arm64-v8a/libil2cpp.so" ]; then
  mkdir -p "$WORK/_xapk"
  unzip -oq "$XAPK" -d "$WORK/_xapk"
  for f in com.GordianGP.apk base_assets.apk config.arm64_v8a.apk; do
    unzip -oq "$WORK/_xapk/$f" 'assets/*' 'lib/*' -d "$WORK" 2>/dev/null || true
  done
  rm -rf "$WORK/_xapk"
fi

echo "== 2. Cpp2IL (ISIL dump for method addresses, diffable-cs for fields/enums)"
rm -f "$ROOT/extract/android/meta_cache.json" "$ROOT/extract/android/statics.pkl"
"$ROOT/tools/cpp2il_android.sh" "$WORK" --output-as isil --output-to "$ROOT/extract/android/isil" >/dev/null
"$ROOT/tools/cpp2il_android.sh" "$WORK" --output-as diffable-cs --output-to "$ROOT/extract/android/cs" >/dev/null

echo "== 3. English strings"
I2=$(grep -l "KeenStrike_desc" "$WORK"/assets/bin/Data/[0-9a-f]* | head -1)
py "$ROOT/tools/extract_i2.py" "$I2" "$ROOT/extract/android/strings_en.json"

echo "== 4. emulate Init()/tables from libil2cpp.so"
py "$ROOT/tools/extract_android.py" "$WORK" "$ROOT/extract/android/data" all

echo "== 5. build web/data"
py "$ROOT/tools/build_data.py"

echo "== 6. game art for local use (needs the PC install; skip if absent)"
PC_DATA="${PC_DATA:-$HOME/Lutris/Gordian Quest/GordianQuest_Data}"
if [ -d "$PC_DATA" ]; then py "$ROOT/tools/extract_art.py" "$PC_DATA" "$ROOT/web/assets"; py "$ROOT/tools/build_data.py"; fi

echo "== 7. card mastery options, computed by the game's own code (needs the PC install + mono/mcs; skip if absent)"
if [ -d "$PC_DATA" ] && command -v mono >/dev/null && command -v mcs >/dev/null; then python3 "$ROOT/tools/extract_mastery.py" "$PC_DATA"; fi
