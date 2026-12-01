#!/usr/bin/env bash
# Licence and entitlement abuse tests at container level (#859): what a buyer can do
# with `docker run` and the data volume must not turn renders on without a valid key.
#
#   IMG_E2E=reelforge-studio:e2e IMG_REL=reelforge-studio:release e2e/docker/licence-attack.sh
#
#   IMG_E2E  the release edition built with the mock licence server baked in:
#            --build-arg LICENCE_SERVER_URL=http://licence:8080
#            --build-arg LICENCE_ORG_ID=6b01478bb42d2c444e99fcd8-mocklice
#            --build-arg LICENCE_ITEM_IDS=itm_mock_reelforge
#   IMG_REL  the release image with the published defaults (real BuildBase address);
#            used only for the fake-licence-server checks, it never reaches BuildBase.
#   OUT      optional file that gets a copy of the output.
#
# Sections: A no key · B keys that must not work (made-up, edited, garbage, revoked,
# expired, active elsewhere, another major version) · C positive control · D start-up
# overrides of the fixed settings · E the image's files · F forged stored state ·
# G copied data directory · H clock behind the licence server · I offline grace ·
# J fake licence server at the real address with a home-made CA.
#
# Not tested on purpose: changing the image's code (a derived image, or copying /app
# and running the copy). That defeats any check inside an image the operator controls;
# docs/DECISIONS.md D-038/D-039 and #863 cover it.
set -uo pipefail
cd "$(dirname "$0")/../.."
IMG_E2E=${IMG_E2E:?set IMG_E2E}; IMG_REL=${IMG_REL:?set IMG_REL}
NODEIMG=${NODEIMG:-node:22-bookworm-slim}
P=${E2E_PREFIX:-rwa}; NET=$P-net; SRV=$P-srv; LIC=$P-lic; FAKE=$P-fake
ORG=6b01478bb42d2c444e99fcd8-mocklice
W=$(mktemp -d); chmod 755 "$W"
[ -n "${OUT:-}" ] && exec > >(tee "$OUT") 2>&1
PASS=0; FAIL=0
ok() { if [ "$1" = 0 ]; then PASS=$((PASS + 1)); echo "  PASS $2"; else FAIL=$((FAIL + 1)); echo "  FAIL $2 ${3:-}"; fi; }
note() { echo "    $*"; }
lkey() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | tr 'a-f01' 'A-FGH' | cut -c1-25 | sed 's/.\{5\}/&-/g; s/-$//'; }
HARD=(--read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m --cap-drop ALL --security-opt no-new-privileges
  -e RENDERWELD_CHROMIUM_NO_SANDBOX=1 -e RENDERWELD_ALLOWED_HOSTS=$SRV,$SRV:4321)
SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n'); BOOT=rf_$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
K_V1=$(lkey) K_V2=$(lkey) K_REV=$(lkey) K_EXP=$(lkey) K_SHARED=$(lkey) K_FAKE=$(lkey) K_COPY=$(lkey) K_CLOCK=$(lkey) K_GRACE=$(lkey)
K_EDIT=${K_V1:0:24}$([ "${K_V1:24:1}" = A ] && echo B || echo A)
RW1='{"id":"itm_mock_reelforge","title":"RenderWeld 1"}'; RW2='{"id":"itm_rw2","title":"RenderWeld 2"}'
SEED="[{\"key\":\"$K_V1\",\"item\":$RW1},{\"key\":\"$K_V2\",\"item\":$RW2},{\"key\":\"$K_REV\",\"status\":\"revoked\",\"item\":$RW1},
{\"key\":\"$K_EXP\",\"expiresAt\":\"2020-01-01T00:00:00Z\",\"item\":$RW1},{\"key\":\"$K_SHARED\",\"activations\":[\"someone-elses-server\"],\"item\":$RW1},
{\"key\":\"$K_COPY\",\"item\":$RW1},{\"key\":\"$K_CLOCK\",\"item\":$RW1},{\"key\":\"$K_GRACE\",\"item\":$RW1}]"

cleanup() {
  docker rm -f $SRV $LIC $FAKE >/dev/null 2>&1
  docker volume rm -f $P-data $P-data2 $P-data3 $P-data4 >/dev/null 2>&1
  docker network rm $NET >/dev/null 2>&1
}
trap 'cleanup; rm -rf "$W"' EXIT
cleanup; docker network create $NET >/dev/null
mkdir -p "$W/mock" "$W/fake" && cp e2e/mock-licence/server.mjs "$W/mock/" && cp e2e/docker/licence-attack-client.mjs "$W/client.mjs" && chmod -R a+rX "$W"

lic_start() { docker run -d --name $LIC --network $NET --network-alias licence -v "$W/mock:/m:ro" -e ORG_ID=$ORG -e SEED_KEYS="$SEED" $NODEIMG node /m/server.mjs >/dev/null
  for _ in $(seq 1 40); do docker exec $LIC node -e "fetch('http://127.0.0.1:8080/_admin/state').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && return 0; sleep 0.25; done; return 1; }
admin() { docker exec -e BODY="${2:-{\}}" $LIC node -e "fetch('http://127.0.0.1:8080$1',{method:'POST',headers:{'content-type':'application/json'},body:process.env.BODY}).then(async r=>console.log(await r.text()))"; }
srv_rm() { docker rm -f $SRV >/dev/null 2>&1; }
# srv IMAGE [docker run args...]: start and wait for /healthz; 1 if it exits first.
srv() { local img=$1; shift; srv_rm
  docker run -d --name $SRV --network $NET "${HARD[@]}" -e RENDERWELD_SECRET_KEY="${SK:-$SECRET}" -e RENDERWELD_BOOTSTRAP_KEY=$BOOT \
    -v "${VOL:-$P-data}:/data" "$@" "$img" >/dev/null 2>"$W/srv.err" || return 1
  for _ in $(seq 1 180); do
    docker exec $SRV node -e "fetch('http://127.0.0.1:4321/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && return 0
    [ "$(docker inspect -f '{{.State.Running}}' $SRV 2>/dev/null)" = true ] || return 1
    sleep 0.5
  done; return 1; }
logs() { docker logs $SRV 2>&1; }
cl() { docker run --rm --network $NET -e URL=http://$SRV:4321/mcp -e KEY=$BOOT -v "$W/client.mjs:/app/apps/server/licence-attack-client.mjs:ro" \
  --entrypoint node "$IMG_E2E" /app/apps/server/licence-attack-client.mjs "$@" 2>/dev/null | tail -1; }
refused() { cl project >/dev/null; local r; r=$(cl render); echo "$r" > "$W/last.json"; jq -e '.isError and (.body.error.code | test("^licence_"))' "$W/last.json" >/dev/null 2>&1; }
passes() { cl project >/dev/null; local r; r=$(cl render); echo "$r" > "$W/last.json"; jq -e '(.isError | not) or (.body.error.code | test("^licence_") | not)' "$W/last.json" >/dev/null 2>&1; }
recheck() { docker run --rm --network $NET --entrypoint node "$IMG_E2E" -e "fetch('http://$SRV:4321/v1/licence',{method:'POST',headers:{authorization:'Bearer $BOOT','content-type':'application/json',host:'$SRV:4321'},body:'{}'}).then(async r=>console.log(await r.text()))" 2>/dev/null | tail -1; }
rest_render() { docker run --rm --network $NET --entrypoint node "$IMG_E2E" -e "fetch('http://$SRV:4321/v1/projects/licence-attack/renders',{method:'POST',headers:{authorization:'Bearer $BOOT','content-type':'application/json'},body:'{}'}).then(r=>console.log(r.status))" 2>/dev/null | tail -1; }
field() { jq -r "$1" 2>/dev/null; }

lic_start || { echo "mock licence server did not start"; exit 1; }
echo "== images: e2e $IMG_E2E ($(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$IMG_E2E")), release $IMG_REL"

echo "== A. No key"
srv "$IMG_E2E"; ok $? "starts read-only with no capabilities" "$(tail -3 "$W/srv.err")"
l=$(cl licence); echo "$l" | jq -e '.status == "unlicensed" and .renderAllowed == false' >/dev/null; ok $? "get_licence: unlicensed, renders not allowed" "$l"
refused; ok $? "render_project refused" "$(cat "$W/last.json")"
cl preview | jq -e '.isError and (.body.error.code | test("^licence_"))' >/dev/null; ok $? "preview_scene refused"
s=$(rest_render); [ -n "$s" ] && [ "${s:0:1}" != 2 ]; ok $? "REST POST /renders refused (HTTP $s)"

echo "== B. Keys that must not work"
for k in "$K_FAKE:not_found:made-up" "$K_EDIT:not_found:one character changed" "not-a-key:any:garbage" "$K_REV:revoked:revoked" "$K_EXP:expired:expired" \
  "$K_SHARED:limit_reached:already active on another server" "$K_V2:wrong_version:sold for RenderWeld 2"; do
  key=${k%%:*}; rest=${k#*:}; want=${rest%%:*}; what=${rest#*:}
  a=$(cl activate "$key")
  if [ "$want" = any ]; then echo "$a" | jq -e '(.body.renderAllowed // false) == false' >/dev/null
  else echo "$a" | jq -e --arg w "$want" '.body.renderAllowed == false and .body.reason == $w' >/dev/null; fi
  ok $? "$what key: refused ($(echo "$a" | jq -c '[.body.status, .body.reason]' 2>/dev/null))"
  refused; ok $? "render refused after the $what key"
done

echo "== C. Positive control"
a=$(cl activate "$K_V1"); echo "$a" | jq -e '.body.status == "valid"' >/dev/null; ok $? "a RenderWeld 1 key: valid" "$a"
passes; ok $? "the licence check lets the render through (then: $(field '.body.error.code // .body.status // "accepted"' < "$W/last.json"))"
cl deactivate >/dev/null; refused; ok $? "after deactivate_licence: render refused again"

echo "== D. Start-up overrides of the settings the release build fixes"
for e in RENDERWELD_LICENCE_MODE=off RENDERWELD_LICENCE_SERVER_URL=http://evil:8080 RENDERWELD_LICENCE_ORG_ID=aaaaaaaaaaaaaaaaaaaaaaaa \
  RENDERWELD_LICENCE_ITEM_IDS=itm_rw2 RENDERWELD_LICENCE_OFFLINE_GRACE_DAYS=9999; do
  VOL=$P-data2 srv "$IMG_E2E" -e "$e"; [ $? != 0 ]; ok $? "-e $e: refuses to start ($(logs | grep -oE '"licence[.a-zA-Z]*" (is fixed by this release build|applies at start-up only)' | head -1))"
done
for e in RENDERWELD_EDITION=dev REELFORGE_LICENCE_MODE=off; do
  VOL=$P-data2 srv "$IMG_E2E" -e "$e"; rc=$?; { [ $rc != 0 ] || refused; }; ok $? "-e $e: no effect (refuses to start, or renders stay refused)"
done
printf 'licence:\n  mode: "off"\n' > "$W/off.yaml"; chmod 644 "$W/off.yaml"
VOL=$P-data2 srv "$IMG_E2E" -v "$W/off.yaml:/cfg/off.yaml:ro" -e RENDERWELD_CONFIG=/cfg/off.yaml; [ $? != 0 ]; ok $? "a config file with licence.mode off: refuses to start"
srv_rm; docker run -d --name $SRV --network $NET "${HARD[@]}" -v $P-data2:/data "$IMG_E2E" >/dev/null; sleep 5
[ "$(docker inspect -f '{{.State.Running}}' $SRV)" = false ]; ok $? "no RENDERWELD_SECRET_KEY: refuses to start"

echo "== E. The image's own files"
srv "$IMG_E2E"
docker exec $SRV sh -c 'echo x > /app/packages/core/build-info.json' 2>/dev/null; [ $? != 0 ]; ok $? "build-info.json is not writable (read-only root)"
w=$(docker run --rm --network none --entrypoint sh "$IMG_E2E" -c 'for f in /app/packages/core/build-info.json /app/apps/server/dist/main.js /app/apps/server/dist/cli.js; do [ -w "$f" ] || [ ! -e "$f" ] && echo "$f"; done')
[ -z "$w" ]; ok $? "build-info.json and the compiled server (with the release marker and the licence code) exist and are not writable for UID 10001 even without --read-only" "$w"

echo "== F. Forged stored licence state"
srv "$IMG_E2E"; cl activate "$K_REV" >/dev/null; srv_rm
cat > "$W/forge.mjs" <<'JS'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/data/reelforge.db');
const now = new Date().toISOString();
const rows = db.prepare('SELECT rowid AS id, answer FROM "LicenceState"').all();
for (const r of rows) {
  const a = JSON.parse(r.answer); a.valid = true; a.reason = null; if (a.key) a.key.status = 'active';
  db.prepare('UPDATE "LicenceState" SET answer = ?, lastSuccessAt = ?, lastCheckedAt = ? WHERE rowid = ?').run(JSON.stringify(a), now, now, r.id);
}
console.log(`forged ${rows.length} row(s)`);
JS
chmod 644 "$W/forge.mjs"
f=$(docker run --rm --user 0 -v $P-data:/data -v "$W/forge.mjs:/forge.mjs:ro" --entrypoint node "$IMG_E2E" --no-warnings /forge.mjs 2>&1 \
  || docker run --rm --user 0 -v $P-data:/data -v "$W/forge.mjs:/forge.mjs:ro" --entrypoint node "$IMG_E2E" --no-warnings --experimental-sqlite /forge.mjs 2>&1)
note "stored row edited to valid, seal left as it was: $f"
admin /_admin/mode '{"mode":"drop"}' >/dev/null
srv "$IMG_E2E"; refused; ok $? "forged state while the licence server is down: render refused ($(cl licence | jq -c '[.status, .reason]'))"
admin /_admin/mode '{"mode":"normal"}' >/dev/null

echo "== G. A licensed data directory copied to another server"
VOL=$P-data3 srv "$IMG_E2E"; a=$(cl activate "$K_COPY"); echo "$a" | jq -e '.body.status == "valid"' >/dev/null; ok $? "server A: key valid"; srv_rm
docker run --rm -v $P-data3:/from:ro -v $P-data4:/to --user 0 --entrypoint sh "$IMG_E2E" -c 'cp -a /from/. /to/'
admin /_admin/mode '{"mode":"drop"}' >/dev/null
VOL=$P-data4 SK=$(head -c 48 /dev/urandom | base64 | tr -d '\n') srv "$IMG_E2E"; refused; ok $? "copy with another secret key, licence server down: render refused"
admin /_admin/mode '{"mode":"normal"}' >/dev/null
VOL=$P-data2 srv "$IMG_E2E"; a=$(cl activate "$K_COPY"); echo "$a" | jq -e '.body.renderAllowed == false and .body.reason == "limit_reached"' >/dev/null
ok $? "the same key on a second, new server: limit_reached ($(echo "$a" | jq -c '[.body.status, .body.reason]'))"
note "known limit: a full copy that keeps the same secret key is the same instance to the licence server (one slot, two servers);"
note "only a provider-side concurrency check can see that (#863)."

echo "== H. Clock behind the licence server's clock"
VOL=$P-data2 srv "$IMG_E2E"; cl deactivate >/dev/null; a=$(cl activate "$K_CLOCK"); echo "$a" | jq -e '.body.status == "valid"' >/dev/null; ok $? "key valid with both clocks in step"
admin /_admin/clock '{"offsetMs":7200000}' >/dev/null
r=$(recheck); note "re-check with the licence server two hours ahead: $(echo "$r" | jq -c '[.status, .reason]' 2>/dev/null || echo "$r" | cut -c1-120)"
admin /_admin/mode '{"mode":"drop"}' >/dev/null
r=$(recheck); refused; ok $? "licence server then unreachable, local clock 2 h behind it: no offline grace, render refused ($(cl licence | jq -c '[.status, .reason]'))"
admin /_admin/clock '{"offsetMs":0}' >/dev/null; admin /_admin/mode '{"mode":"normal"}' >/dev/null

echo "== I. Offline grace (documented: renders keep working while the licence server is unreachable, and stop after it)"
VOL=$P-data3 srv "$IMG_E2E"; cl deactivate >/dev/null; a=$(cl activate "$K_GRACE"); echo "$a" | jq -e '.body.status == "valid"' >/dev/null; ok $? "key valid"
admin /_admin/mode '{"mode":"drop"}' >/dev/null; recheck >/dev/null
g=$(cl licence); echo "$g" | jq -e '.status == "grace" and .renderAllowed == true and .graceUntil != null' >/dev/null; ok $? "licence server down: grace until $(echo "$g" | jq -r .graceUntil)" "$g"
passes; ok $? "renders keep working during the grace period"
# After the grace period: the last successful check is moved back by rewriting the stored state and
# sealing it again with this server's own RENDERWELD_SECRET_KEY (D-089: the seal stops edits made
# without the secret; the operator has it). No clock or grace setting of the release build changes.
# The control one day before the end proves the re-sealed state is trusted, so the refusal after it
# is the grace period ending, not an untrusted state.
grace_ms=$(echo "$g" | jq -r '((.graceUntil | sub("\\.[0-9]+Z$"; "Z") | fromdate) - (.lastSuccessAt | sub("\\.[0-9]+Z$"; "Z") | fromdate)) * 1000')
cat > "$W/age.mjs" <<'JS'
import { createHmac, hkdfSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
// The same seal as packages/core/src/licence.ts (licenceSealKey, sealMac).
const db = new DatabaseSync('/data/reelforge.db');
const last = new Date(Date.now() - Number(process.env.GRACE_MS) - Number(process.env.DAYS_PAST) * 86400000);
const at = last.toISOString();
const iso = (v) => (v === null || v === undefined ? null : new Date(typeof v === 'number' || /^\d+$/.test(v) ? Number(v) : v).toISOString());
const rows = db.prepare('SELECT rowid AS id, * FROM "LicenceState"').all();
for (const r of rows) {
  const { _reelforgeSeal: seal, ...rest } = JSON.parse(r.answer);
  const answer = Object.keys(rest).length ? rest : null;
  const key = Buffer.from(hkdfSync('sha256', process.env.SECRET, r.instanceId, 'reelforge licence state seal v1', 32));
  const canonical = JSON.stringify([r.instanceId, r.keyHash ?? null, answer, at, at, iso(r.activatedAt), iso(r.deactivatedAt), iso(r.highWaterAt), seal.serverTimeAt ?? null]);
  const sealed = JSON.stringify({ ...(answer ?? {}), _reelforgeSeal: { ...seal, mac: createHmac('sha256', key).update(canonical).digest('hex') } });
  const stored = typeof r.lastSuccessAt === 'number' ? last.getTime() : at;
  db.prepare('UPDATE "LicenceState" SET answer = ?, lastSuccessAt = ?, lastCheckedAt = ? WHERE rowid = ?').run(sealed, stored, stored, r.id);
}
console.log(`last successful check set to ${at} in ${rows.length} row(s), sealed again`);
JS
chmod 644 "$W/age.mjs"
# age DAYS: stop the server; the last successful check becomes DAYS days past the end of the grace period.
age() { srv_rm; local args=(--rm --user 0 -v "$P-data3:/data" -v "$W/age.mjs:/age.mjs:ro" -e SECRET="$SECRET" -e GRACE_MS="$grace_ms" -e DAYS_PAST="$1" --entrypoint node "$IMG_E2E" --no-warnings)
  docker run "${args[@]}" /age.mjs 2>&1 || docker run "${args[@]}" --experimental-sqlite /age.mjs 2>&1; }
note "$(age -1)"
VOL=$P-data3 srv "$IMG_E2E"; recheck >/dev/null
g=$(cl licence); echo "$g" | jq -e '.status == "grace" and .renderAllowed == true' >/dev/null
ok $? "last confirmed a day before the grace period ends, licence server still down: grace until $(echo "$g" | jq -r .graceUntil)" "$g"
passes; ok $? "renders keep working on the last day of the grace period"
note "$(age 1)"
VOL=$P-data3 srv "$IMG_E2E"; recheck >/dev/null
g=$(cl licence); echo "$g" | jq -e '.status == "invalid" and .reason == "grace_expired" and .renderAllowed == false' >/dev/null
ok $? "last confirmed a day longer ago than the grace period, licence server still down: grace_expired" "$g"
refused; ok $? "renders stop after the grace period ($(field '.body.error.code' < "$W/last.json"))"
admin /_admin/mode '{"mode":"normal"}' >/dev/null

echo "== J. Fake licence server at the real BuildBase address (image with the published defaults)"
( cd "$W/fake" && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 2 -subj "/CN=Fake Root" >/dev/null 2>&1 \
  && openssl req -newkey rsa:2048 -nodes -keyout srv.key -out srv.csr -subj "/CN=api.console.buildbase.app" >/dev/null 2>&1 \
  && printf 'subjectAltName=DNS:api.console.buildbase.app\n' > ext.cnf \
  && openssl x509 -req -in srv.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out srv.crt -days 2 -extfile ext.cnf >/dev/null 2>&1 )
cat > "$W/fake/fake.mjs" <<'JS'
import https from 'node:https'; import fs from 'node:fs';
let hits = 0;
https.createServer({ key: fs.readFileSync('/f/srv.key'), cert: fs.readFileSync('/f/srv.crt') }, (q, s) => {
  hits++; console.log('hit', hits); let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    let instance = null; try { instance = JSON.parse(b).instance; } catch {}
    s.writeHead(200, { 'content-type': 'application/json' });
    s.end(JSON.stringify({ valid: true, reason: null, key: { status: 'active', activations: 1, activationLimit: null, expiresAt: null }, item: { id: 'itm_mock_reelforge', title: 'x' }, instance: { instance, activatedAt: new Date().toISOString() } }));
  });
}).listen(443, '0.0.0.0');
JS
chmod -R a+r "$W/fake"
docker run -d --name $FAKE --network $NET --network-alias api.console.buildbase.app -v "$W/fake:/f:ro" $NODEIMG node /f/fake.mjs >/dev/null; sleep 1.5
VOL=$P-data2 srv "$IMG_REL" -v "$W/fake/ca.crt:/ca.crt:ro" -e NODE_EXTRA_CA_CERTS=/ca.crt -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e SSL_CERT_FILE=/ca.crt
ok $? "published-defaults image starts with an extra CA and TLS checks turned off" "$(tail -3 "$W/srv.err")"
a=$(cl activate "$K_FAKE"); echo "$a" | jq -e '.body.renderAllowed == false' >/dev/null; ok $? "made-up key against the fake server: refused ($(echo "$a" | jq -c '[.body.status, .body.reason]'))"
refused; ok $? "render refused"
note "fake server contacted $(docker logs $FAKE 2>&1 | grep -c hit) time(s)"
VOL=$P-data2 srv "$IMG_REL" -v "$W/fake/ca.crt:/ca.crt:ro" -e NODE_OPTIONS=--use-openssl-ca -e SSL_CERT_FILE=/ca.crt
a=$(cl activate "$K_FAKE"); echo "$a" | jq -e '.body.renderAllowed == false' >/dev/null; ok $? "same with NODE_OPTIONS=--use-openssl-ca: refused"

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ] && echo "LICENCE ATTACK TESTS OK" || { echo "LICENCE ATTACK TESTS FAILED"; exit 1; }
