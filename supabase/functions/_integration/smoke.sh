#!/bin/bash
# Smoke test of the real index.ts wiring against the running local Supabase stack (does not need migration 7).
# Usage (from the main repo so `supabase status` works):  bash supabase/functions/_integration/smoke.sh
# Creates a throwaway user and deletes it again. Requires deno (or `npx deno`) and curl.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
eval "$(cd "${TARRY_MAIN_REPO:-/Users/peter/orca/projects/tarry}" && supabase status -o env 2>/dev/null | sed 's/^/export /')"
API="${API_URL:-http://127.0.0.1:54321}"
EMAIL="smoke-$RANDOM@example.com"
DENO="${DENO:-npx --yes deno}"

USER_JSON=$(curl -s "$API/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
  -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"smoke-pass-123\",\"email_confirm\":true}")
UID_=$(echo "$USER_JSON" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
cleanup() { curl -s -X DELETE "$API/auth/v1/admin/users/$UID_" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" >/dev/null; kill ${PID:-0} 2>/dev/null || true; }
trap cleanup EXIT

JWT=$(curl -s "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"smoke-pass-123\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["access_token"])')
DEVICE=$(curl -s "$API/rest/v1/rpc/register_device" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $JWT" -H 'Content-Type: application/json' \
  -d '{"p_device_name":"smoke","p_platform":"macos","p_public_key":"pk"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')

export DENO_SERVE_ADDRESS=tcp:127.0.0.1:18091
export SUPABASE_URL="$API" SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" RELAY_HMAC_SECRET=smoke-secret
cd "$ROOT"
$DENO run --no-lock --allow-env --allow-net --allow-read relay-token/index.ts >/tmp/tarry-smoke.log 2>&1 &
PID=$!
for _ in $(seq 1 40); do grep -q "Listening" /tmp/tarry-smoke.log 2>/dev/null && break; sleep 0.5; done
PORT=18091

echo "relay-token (active device):"
curl -s "http://127.0.0.1:$PORT/relay-token" -H "Authorization: Bearer $JWT" -H 'Content-Type: application/json' -d "{\"device_id\":\"$DEVICE\"}"; echo
echo "relay-token (bad jwt):"
curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:$PORT/relay-token" -H "Authorization: Bearer nope" -H 'Content-Type: application/json' -d "{\"device_id\":\"$DEVICE\"}"
