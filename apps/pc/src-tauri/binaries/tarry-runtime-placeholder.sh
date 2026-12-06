#!/bin/sh
# PLACEHOLDER for the Tarry Agent Runtime sidecar (replaced by the real @tarry/runtime build).
#
# Real binary contract (see apps/pc/docs/SIDECAR.md):
#   path:   src-tauri/binaries/tarry-runtime-<target-triple>[.exe]   (Tauri externalBin)
#   stdin:  first line = one JSON config object, then optional {"type":"command",...} lines
#   stdout: NDJSON. One JSON object per line, {"type":"status","state":"ready", ...}
#   exit:   on stdin EOF the runtime shuts down gracefully
echo '{"type":"status","state":"starting","placeholder":true}'
IFS= read -r CONFIG
echo '{"type":"status","state":"ready","placeholder":true,"port":0,"queueLength":0,"engine":null,"availableEngines":[],"memoryStatus":"off"}'
while IFS= read -r LINE; do
  case "$LINE" in
    *'"shutdown"'*) break ;;
  esac
done
echo '{"type":"status","state":"stopped","placeholder":true}'
