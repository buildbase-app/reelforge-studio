#!/usr/bin/env bash
# Headless agent acceptance run for the motion component library (#382, as in #16).
#
# Starts a local server with a fresh data directory and a freshly generated API key, gives a headless Claude Code
# (`claude -p`, MCP tools only, strict MCP config) three briefs in three frame shapes from briefs.json, and then
# checks the results over the REST API with templates-acceptance.mjs: every render succeeded at the requested size,
# no scene is raw HTML/CSS, and the three runs used at least five distinct catalogue templates. The briefs never
# name a template; the agent has to find them in the catalogue.
#
#   export RENDERWELD_CHROMIUM_PATH=/path/to/chrome-headless-shell
#   e2e/agent/templates-acceptance.sh                       # all three briefs
#   ONLY=howto-1x1 e2e/agent/templates-acceptance.sh        # one brief
#   URL=http://127.0.0.1:4321 KEY_FILE=key e2e/agent/templates-acceptance.sh   # an already running server (e.g. the dev image)
#
# CHECK_ONLY=1 skips the agent runs and only checks (with URL, KEY_FILE and the WORK of the earlier run).
# Settings: WORK (scratch dir, default mktemp; holds the key, MCP config, transcripts and videos), OUT (report.json and
# contact sheets, default $WORK/out), PORT (default 4393), MAX_TURNS (default 40, as in #16), WAIT_SECONDS (render wait
# after the agent stops, default 900). The key is written only to $WORK (mode 600) and never printed. The videos stay
# in $WORK; nothing is uploaded anywhere but the local server.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE=$ROOT/e2e/agent
WORK=${WORK:-$(mktemp -d)}
OUT=${OUT:-$WORK/out}
PORT=${PORT:-4393}
MAX_TURNS=${MAX_TURNS:-40}
mkdir -p "$WORK/agent" "$OUT"
command -v claude >/dev/null || { echo "claude (Claude Code CLI) is not on PATH" >&2; exit 2; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is not on PATH" >&2; exit 2; }

if [ -n "${URL:-}" ]; then
  [ -n "${KEY_FILE:-}" ] || { echo "URL needs KEY_FILE (a file holding an API key with write and render scopes)" >&2; exit 2; }
  KEY_FILE=$(cd "$(dirname "$KEY_FILE")" && pwd)/$(basename "$KEY_FILE")
else
  [ -n "${RENDERWELD_CHROMIUM_PATH:-}" ] || echo "warning: RENDERWELD_CHROMIUM_PATH is not set; html scenes need a Chromium" >&2
  (umask 077; echo "rf_$(openssl rand -hex 24)" > "$WORK/key")
  KEY_FILE=$WORK/key
  URL=http://127.0.0.1:$PORT
  echo "== server on $URL (data dir $WORK/data)"
  (
    cd "$ROOT"
    RENDERWELD_DATA_DIR="$WORK/data" RENDERWELD_HOST=127.0.0.1 RENDERWELD_PORT=$PORT RENDERWELD_LICENCE_MODE=off \
      RENDERWELD_BOOTSTRAP_KEY="$(cat "$KEY_FILE")" exec "$ROOT/node_modules/.bin/tsx" apps/server/src/main.ts
  ) > "$WORK/server.log" 2>&1 &
  SERVER=$!
  trap 'kill $SERVER 2>/dev/null || true' EXIT
  for _ in $(seq 1 60); do curl -sf "$URL/healthz" >/dev/null && break; sleep 1; done
  curl -sf "$URL/healthz" >/dev/null || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
fi

(umask 077; printf '{"mcpServers":{"reelforge":{"type":"http","url":"%s/mcp","headers":{"Authorization":"Bearer %s"}}}}' "$URL" "$(cat "$KEY_FILE")" > "$WORK/mcp.json")

# CHECK_ONLY=1 with URL and KEY_FILE: only the checks, against a server whose projects an earlier run made (WORK keeps the transcripts).
ids=$([ "${CHECK_ONLY:-}" = 1 ] || node -e 'for (const b of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).briefs) console.log(b.id)' "$HERE/briefs.json")
for id in $ids; do
  if [ -n "${ONLY:-}" ] && ! grep -qw "$id" <<< "${ONLY//,/ }"; then continue; fi
  echo "== agent run: $id (claude -p, MCP only, --max-turns $MAX_TURNS)"
  started=$(date +%s)
  # From an empty directory (no repository CLAUDE.md or AGENTS.md reaches the agent) and with no built-in tools
  # (--tools ""): the reelforge MCP tools are all it has, so it cannot read a saved tool result with Bash or Read.
  prompt=$(node "$HERE/templates-acceptance.mjs" prompt "$id")
  (cd "$WORK/agent" && claude -p "$prompt" --tools "" \
    --mcp-config "$WORK/mcp.json" --strict-mcp-config --allowedTools mcp__reelforge --max-turns "$MAX_TURNS" \
    --output-format stream-json --verbose < /dev/null > "$WORK/run-$id.jsonl") || echo "   claude exited with $?"
  echo "   wall time $(( $(date +%s) - started )) s"
done

echo "== checks (from the server, not the agent's reply)"
node "$HERE/templates-acceptance.mjs" check --url "$URL" --key-file "$KEY_FILE" --work "$WORK" --out "$OUT" ${ONLY:+--only "$ONLY"}
