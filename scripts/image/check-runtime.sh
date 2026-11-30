#!/usr/bin/env bash
# Runs the image the way docs/DEPLOY.md tells buyers to and checks the runtime
# hardening from the inside (#858):
#
#   - starts and answers /healthz with --read-only, a tmpfs /tmp, --cap-drop ALL,
#     no-new-privileges and the seccomp profile deployment/seccomp/chrome.json
#   - runs as UID:GID 10001:10001, never root
#   - PID 1 (tini) and the server have no capabilities (effective, permitted,
#     bounding, ambient) and NoNewPrivs is set
#   - only /data and /tmp are writable; /app, /usr, /etc and /opt are not
#   - no setuid or setgid file anywhere in the image
#   - the only port the image declares is 4321
#
#   scripts/image/check-runtime.sh reelforge-studio:release
#   SECCOMP=deployment/seccomp/chrome.json scripts/image/check-runtime.sh IMAGE
#
# Needs only docker. Uses throwaway secret and bootstrap keys made here.
set -euo pipefail
IMAGE=${1:?usage: check-runtime.sh IMAGE}
cd "$(dirname "$0")/../.."
SECCOMP=${SECCOMP:-deployment/seccomp/chrome.json}
name=rw-runtime-check-$$
vol=rw-runtime-check-$$
fail=0
bad() { echo "✘ $1"; [ -n "${2:-}" ] && sed 's/^/     /' <<< "$2" | head -10; fail=1; }
ok() { echo "✔ $1"; }
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm -f "$vol" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

echo "== $IMAGE: hardened run"
secret=$(head -c 48 /dev/urandom | base64 | tr -d '\n')
boot=rf_$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
docker run -d --name "$name" \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --security-opt "seccomp=$SECCOMP" \
  --pids-limit 512 --memory 2g \
  -e RENDERWELD_SECRET_KEY="$secret" -e RENDERWELD_BOOTSTRAP_KEY="$boot" \
  -v "$vol:/data" "$IMAGE" >/dev/null
healthy=0
for _ in $(seq 1 90); do
  if docker exec "$name" node -e "fetch('http://127.0.0.1:4321/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then healthy=1; break; fi
  [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = true ] || break
  sleep 1
done
[ "$healthy" = 1 ] && ok "starts and answers /healthz with --read-only, --cap-drop ALL, no-new-privileges and the seccomp profile" \
  || { bad "does not start hardened" "$(docker logs "$name" 2>&1 | tail -15)"; echo "RUNTIME CHECK FAILED ($IMAGE)"; exit 1; }

ids=$(docker exec "$name" sh -c 'echo "$(id -u):$(id -g)"')
[ "$ids" = 10001:10001 ] && ok "runs as 10001:10001" || bad "runs as $ids, expected 10001:10001"
procs=$(docker exec "$name" sh -c 'for s in /proc/[0-9]*/status; do awk "/^(Name|Uid|CapInh|CapPrm|CapEff|CapBnd|CapAmb|NoNewPrivs):/ {printf \"%s=%s \", \$1, \$2} END {print \"\"}" "$s" 2>/dev/null; done')
rootp=$(grep -E 'Uid:=0 ' <<< "$procs" || true)
[ -z "$rootp" ] && ok "no process runs as root" || bad "processes running as root" "$rootp"
caps=$(grep -Ev 'CapInh:=0+ CapPrm:=0+ CapEff:=0+ CapBnd:=0+ CapAmb:=0+ ' <<< "$procs" | grep -v '^$' || true)
[ -z "$caps" ] && ok "no capabilities in any process (inheritable, permitted, effective, bounding, ambient)" || bad "processes with capabilities" "$caps"
nnp=$(grep -v 'NoNewPrivs:=1' <<< "$procs" | grep -v '^$' || true)
[ -z "$nnp" ] && ok "no_new_privs set on every process" || bad "processes without no_new_privs" "$nnp"

for d in /app /app/packages/core /usr/local/bin /etc /opt/chrome-headless-shell /; do
  if docker exec "$name" sh -c "touch '$d/.rw-write-test' 2>/dev/null"; then bad "$d is writable"; else ok "$d is not writable"; fi
done
for d in /data /tmp; do
  docker exec "$name" sh -c "touch '$d/.rw-write-test' && rm '$d/.rw-write-test'" && ok "$d is writable (expected)" || bad "$d is not writable"
done
# Without --read-only too: the image's own files belong to root, so the server's user cannot change them.
w=$(docker run --rm --network none --entrypoint sh "$IMAGE" -c 'for d in /app /app/apps/server/src /app/packages/core /app/packages/core/src/config /usr/local/bin; do touch "$d/.rw-write-test" 2>/dev/null && echo "$d"; done' || true)
[ -z "$w" ] && ok "the image's code and settings are read-only for UID 10001 even without --read-only" || bad "writable for UID 10001 without --read-only" "$w"
mnt=$(docker exec "$name" sh -c "grep -E ' /tmp ' /proc/mounts")
grep -q nosuid <<< "$mnt" && ok "/tmp is mounted nosuid" || bad "/tmp is not nosuid" "$mnt"

# Setuid and setgid files are inert with no-new-privileges, but a buyer may forget the flag.
suid=$(docker run --rm --network none --user 0 --entrypoint sh "$IMAGE" -c 'find / -xdev \( -path /proc -o -path /sys -o -path /dev \) -prune -o -type f -perm /6000 -print' || true)
[ -z "$suid" ] && ok "no setuid or setgid files" || bad "setuid or setgid files ($(wc -l <<< "$suid"))" "$suid"
ports=$(docker image inspect -f '{{range $p, $_ := .Config.ExposedPorts}}{{$p}} {{end}}' "$IMAGE")
[ "$ports" = "4321/tcp " ] && ok "declares only port 4321" || bad "declared ports: $ports"
listen=$(docker exec "$name" sh -c "cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk '\$4==\"0A\" {print \$2}'" | sort -u | tr '\n' ' ')
grep -Eq '^(([0-9A-F]+:10E1) ?)+$' <<< "$listen" && ok "listens on 4321 only" || bad "listening sockets (hex addr:port): $listen"

[ "$fail" = 0 ] && echo "RUNTIME HARDENING OK ($IMAGE)" || { echo "RUNTIME HARDENING CHECK FAILED ($IMAGE)"; exit 1; }
