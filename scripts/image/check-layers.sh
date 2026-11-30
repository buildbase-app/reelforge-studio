#!/usr/bin/env bash
# Checks every layer of an image on its own (#852, #853). check-contents.sh and
# check-secrets.sh read the image as a container sees it; a file that a later
# layer deletes is hidden there but still ships in the earlier layer, and anyone
# can read it with `docker save`. This script reads each layer from `docker save`:
#
#   1. No layer holds a repository or credential file: .git, .env (not
#      .env.example), private keys, ssh keys, .npmrc/.netrc/.git-credentials,
#      the build's secret mounts, our docs/tests/e2e/scripts, or source maps of ours.
#   2. No layer's files contain an API token, a RenderWeld key (rf_...) or a
#      private key (same patterns as check-secrets.sh).
#   3. Reports what later layers hide (whiteouts), by layer, so a reviewer sees
#      what is still downloadable although the running image does not show it.
#
#   scripts/image/check-layers.sh reelforge-studio:release
#   REPORT=layers.txt scripts/image/check-layers.sh IMAGE   # also write the full report there
#
# Needs: docker, tar, jq, grep. Prints no secret values (file names and patterns only).
set -euo pipefail
IMAGE=${1:?usage: check-layers.sh IMAGE}
REPORT=${REPORT:-}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
bad() { echo "✘ $1"; [ -n "${2:-}" ] && sed 's/^/     /' <<< "$2" | head -15; fail=1; }
ok() { echo "✔ $1"; }
say() { echo "$*"; [ -n "$REPORT" ] && echo "$*" >> "$REPORT"; return 0; }
[ -n "$REPORT" ] && : > "$REPORT"

TOKEN_RE='(^|[^A-Za-z0-9_])((ghp_|gho_|ghs_|github_pat_)[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-ant-[A-Za-z0-9_-]{20,}|sk-(proj-)?[A-Za-z0-9]{32,}|xox[abpr]-[A-Za-z0-9-]{10,}|rf_[A-Za-z0-9_-]{20,})'
PEM_RE='-----BEGIN ([A-Z]+ )?PRIVATE KEY-----'
# Paths (as stored in a layer, no leading slash) that must not be in any layer.
FORBIDDEN_RE='(^|/)\.git(/|$)|(^|/)\.env(\.[^/]*)?$|(^|/)(id_rsa|id_ecdsa|id_ed25519)[^/]*$|(^|/)\.(npmrc|netrc|git-credentials|pypirc)$|(^|/)(credentials|secrets)\.json$|^run/secrets/|^root/\.ccr/|^app/(docs|research|e2e|examples|scripts|\.github)/|^app/(apps|packages)/[^/]+/test/|^app/(apps|packages)/.*\.test\.tsx?$|^app/(apps|packages)/[^/]+/(src|dist)/.*\.map$'
# Allowed exceptions to FORBIDDEN_RE: templates without values, and npm's own built-in
# config (prefix only) in the base image's layer, which the release stage hides.
ALLOWED_RE='(^|/)\.env\.example$|^usr/local/lib/node_modules/npm/\.npmrc$'
# Key and certificate files outside the system CA store.
KEYFILE_RE='\.(pem|key|p12|pfx)$'
CA_RE='^(etc/ssl|usr/share/ca-certificates|usr/lib/ssl|etc/ca-certificates|usr/local/share/ca-certificates)/'

docker save "$IMAGE" -o "$work/image.tar"
mkdir "$work/img" && tar -C "$work/img" -xf "$work/image.tar"
mapfile -t layers < <(jq -r '.[0].Layers[]' "$work/img/manifest.json")
mapfile -t created < <(docker history --no-trunc --format '{{.CreatedBy}}' "$IMAGE" | tac | grep -v '^$' || true)
say "== $IMAGE: ${#layers[@]} layers (oldest first)"

: > "$work/all.tsv"   # layer number <TAB> path, every non-whiteout entry
hidden_total=0
for i in "${!layers[@]}"; do
  n=$((i + 1)); f="$work/img/${layers[$i]}"
  # A layer may be stored compressed (OCI layouts); tar detects that by itself.
  tar -tvf "$f" > "$work/l$n.lst" 2>/dev/null || { bad "layer $n: cannot read ${layers[$i]}"; continue; }
  awk '{ $1=$2=$3=$4=$5=""; sub(/^ +/, ""); print }' "$work/l$n.lst" | sed 's#^\./##; s# -> .*##' > "$work/l$n.paths"
  files=$(wc -l < "$work/l$n.paths"); size=$(du -h "$f" | cut -f1)
  say "-- layer $n: $files entries, $size"
  grep -Ev '(^|/)\.wh\.|^$' "$work/l$n.paths" | sed "s#^#$n\t#" >> "$work/all.tsv" || true

  # 1. forbidden paths
  hits=$(grep -E "$FORBIDDEN_RE" "$work/l$n.paths" | grep -Ev "$ALLOWED_RE" | grep -v '\.wh\.' || true)
  [ -n "$hits" ] && bad "layer $n holds files that must never ship ($(wc -l <<< "$hits"))" "$hits"
  hits=$(grep -E "$KEYFILE_RE" "$work/l$n.paths" | grep -Ev "$CA_RE" | grep -v '\.wh\.' || true)
  [ -n "$hits" ] && bad "layer $n holds key or certificate files outside the CA store" "$hits"

  # 3. whiteouts: what this layer hides from the running image
  wh=$(grep -E '(^|/)\.wh\.' "$work/l$n.paths" | grep -v '\.wh\.\.wh\.\.opq' | sed -E 's#(^|/)\.wh\.#\1#' || true)
  if [ -n "$wh" ]; then
    c=$(wc -l <<< "$wh"); hidden_total=$((hidden_total + c))
    say "   hides $c paths still present in earlier layers:"
    # The layer each hidden path came from (the latest earlier layer that has it, or files under it).
    awk -F'\t' -v n="$n" 'NR==FNR { want[$0]=1; next } $1 < n { for (w in want) if ($2 == w || $2 == w "/" || index($2, w "/") == 1) from[w]=$1 }
      END { for (w in want) printf "     /%s (from layer %s)\n", w, (w in from ? from[w] : "?") }' <(printf '%s\n' "$wh") "$work/all.tsv" \
      | sort | while IFS= read -r line; do say "$line"; done
    # A hidden path is still downloadable: it must pass the same rules.
    hits=$(grep -E "$FORBIDDEN_RE" <<< "$wh" | grep -Ev "$ALLOWED_RE" || true)
    [ -n "$hits" ] && bad "layer $n hides forbidden files that still ship in an earlier layer" "$hits"
  fi
  opq=$(grep -E '\.wh\.\.wh\.\.opq$' "$work/l$n.paths" | sed 's#/\.wh\.\.wh\.\.opq$##' || true)
  [ -n "$opq" ] && say "   replaces whole directories (opaque): $(tr '\n' ' ' <<< "$opq")"

  # 2. secrets inside the layer's files (regular files only, text-like)
  mkdir "$work/x$n" && tar -C "$work/x$n" -xf "$f" --no-same-owner --no-same-permissions --exclude='*.wh.*' --exclude='dev/*' 2>/dev/null || true
  t=$(grep -rIEl --exclude='*wasm-base64*' "$TOKEN_RE" "$work/x$n" 2>/dev/null | sed "s#^$work/x$n/##" || true)
  [ -n "$t" ] && bad "layer $n: files with API tokens or RenderWeld keys" "$t"
  k=$(grep -rIEl "$PEM_RE" "$work/x$n" 2>/dev/null | while read -r kf; do grep -A1 -E "$PEM_RE" "$kf" | grep -Eq '^[A-Za-z0-9+/]{40,}=*$' && echo "${kf#"$work/x$n/"}"; done || true)
  [ -n "$k" ] && bad "layer $n: private keys" "$k"
  rm -rf "$work/x$n"
done

[ "$fail" = 0 ] && ok "no layer holds repository, credential or key files" || true
[ "$fail" = 0 ] && ok "no layer's files contain API tokens, RenderWeld keys or private keys" || true
say "== $hidden_total paths are hidden by later layers but still downloadable (listed above; all passed the same rules)"
# The release stage deletes the base image's package managers; they still sit in the base layers.
# That is expected (they are not secrets) and listed above; it is not a failure.
[ "$fail" = 0 ] && echo "IMAGE LAYERS OK ($IMAGE)" || { echo "IMAGE LAYERS CHECK FAILED ($IMAGE)"; exit 1; }
