#!/usr/bin/env bash
# Renders a short video on a published RenderWeld image with a real licence key (#860), run the way
# docs/DEPLOY.md tells buyers to: --read-only, tmpfs /tmp, --cap-drop ALL, no-new-privileges, the
# seccomp profile, UID 10001. Activates the key, renders, downloads, checks the file with ffprobe and
# deactivates again, so the key's activation slot is free afterwards. The key is never printed.
#
#   IMAGE=ghcr.io/buildbase-app/renderweld:1.0.0 LICENCE_KEY=... e2e/docker/published-render.sh
#
#   OUT       directory for published-render.mp4 (default: a temporary directory)
#   MOCK=1    self-test against the mock licence server (alias "licence") instead of BuildBase:
#             IMAGE must be a release edition built with LICENCE_SERVER_URL=http://licence:8080;
#             LICENCE_KEY is then made up and seeded into the mock.
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE=${IMAGE:?set IMAGE}
P=${E2E_PREFIX:-rwp}; NET=$P-net; SRV=$P-srv; LIC=$P-lic
OUT=${OUT:-$(mktemp -d)}; mkdir -p "$OUT"; chmod 777 "$OUT"
cleanup() { docker rm -f $SRV $LIC >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; rm -rf "${W:-}"; }
trap cleanup EXIT
cleanup; W=$(mktemp -d); chmod 755 "$W"
cp e2e/docker/published-render.mjs "$W/client.mjs"; chmod 644 "$W/client.mjs"
docker network create $NET >/dev/null
if [ "${MOCK:-}" = 1 ]; then
  LICENCE_KEY=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | tr 'a-f01' 'A-FGH' | cut -c1-25 | sed 's/.\{5\}/&-/g; s/-$//')
  mkdir -p "$W/mock" && cp e2e/mock-licence/server.mjs "$W/mock/" && chmod -R a+rX "$W/mock"
  docker run -d --name $LIC --network $NET --network-alias licence -v "$W/mock:/m:ro" -e ORG_ID=6b01478bb42d2c444e99fcd8-mocklice \
    -e SEED_KEYS="[{\"key\":\"$LICENCE_KEY\",\"activationLimit\":1}]" "${NODEIMG:-node:22-bookworm-slim}" node /m/server.mjs >/dev/null
  for _ in $(seq 1 30); do docker exec $LIC node -e "fetch('http://127.0.0.1:8080/_admin/state').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && break; sleep 1; done
fi
LICENCE_KEY=${LICENCE_KEY:?set LICENCE_KEY}
SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n'); BOOT=rf_$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
echo "== $IMAGE: hardened server"
docker run -d --name $SRV --network $NET --shm-size=1g \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=1g --cap-drop ALL --security-opt no-new-privileges \
  --security-opt "seccomp=$PWD/deployment/seccomp/chrome.json" \
  -e RENDERWELD_SECRET_KEY="$SECRET" -e RENDERWELD_BOOTSTRAP_KEY="$BOOT" -e RENDERWELD_ALLOWED_HOSTS=$SRV,$SRV:4321 \
  "$IMAGE" >/dev/null
healthy=0
for _ in $(seq 1 90); do
  docker exec $SRV node -e "fetch('http://127.0.0.1:4321/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && { healthy=1; break; }
  [ "$(docker inspect -f '{{.State.Running}}' $SRV)" = true ] || { docker logs $SRV 2>&1 | tail -20; echo "✘ the server stopped"; exit 1; }
  sleep 1
done
[ "$healthy" = 1 ] || { docker logs $SRV 2>&1 | tail -20; echo "✘ the server did not answer /healthz"; exit 1; }
echo "== activate, render, download, deactivate (second container of the same image)"
docker run --rm --network $NET -e URL=http://$SRV:4321/mcp -e KEY="$BOOT" -e LICENCE_KEY="$LICENCE_KEY" \
  -v "$W/client.mjs:/app/apps/server/published-render.mjs:ro" -v "$OUT:/out" \
  --entrypoint node "$IMAGE" /app/apps/server/published-render.mjs
echo "== ffprobe"
docker run --rm --network none -v "$OUT:/o:ro" --entrypoint ffprobe "$IMAGE" -v error -count_frames \
  -show_entries stream=codec_name,width,height,nb_read_frames:format=duration -of compact /o/published-render.mp4 | tee "$W/probe.txt"
grep -q 'codec_name=h264|width=1080|height=1920' "$W/probe.txt" || { echo "✘ not a 1080x1920 H.264 video"; exit 1; }
echo "PUBLISHED IMAGE RENDER OK ($IMAGE) -> $OUT/published-render.mp4"
