#!/usr/bin/env bash
# usage: tools/cpp2il_android.sh <android_unpacked_dir> <extra cpp2il args...>
A="$1"; shift
exec "$(dirname "$0")/bin/Cpp2IL" --force-binary-path "$A/lib/arm64-v8a/libil2cpp.so" \
  --force-metadata-path "$A/assets/bin/Data/Managed/Metadata/global-metadata.dat" \
  --force-unity-version 2022.3.62f2 "$@"
