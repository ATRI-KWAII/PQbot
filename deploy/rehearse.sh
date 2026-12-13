#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $(id -u) != 0 || $(ip -o link show | wc -l) != 1 ]] || ! ip link show lo >/dev/null; then
    echo "Run inside a fresh root network namespace (see docs/deploy.md)." >&2
    exit 1
fi
ip link set lo up
source_dir=$(cd -- "$(dirname -- "$0")/.." && pwd)
node=$(realpath "$(command -v node)")
nginx=$(realpath "$(command -v nginx)")
test -d "$source_dir/node_modules/ws"
lab=$(mktemp -d /run/pqbot-rehearsal.XXXXXX)
name=$(basename "$lab")
account=pqr$(printf '%s' "$name" | cut -d. -f2 | tr '[:upper:]' '[:lower:]')
unit="/run/systemd/system/$name.service"
state="/var/lib/$name"
cleanup() {
    local result=$?
    trap - EXIT ERR
    set +e
    if (( result != 0 )); then
        journalctl -u "$name.service" -n 20 --no-pager >&2
        if [[ -f "$lab/nginx-error.log" ]]; then tail -n 20 "$lab/nginx-error.log" >&2; fi
    fi
    for pid in "$site_probe" "$gateway_pid" "$nginx_pid"; do
        if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; fi
    done
    if [[ -f "$unit" ]]; then
        systemctl stop "$name.service" || result=1
        systemctl reset-failed "$name.service" 2>/dev/null
        rm -f -- "$unit" || result=1
        systemctl daemon-reload || result=1
    fi
    rm -rf -- "$lab" "$state" || result=1
    if [[ -n "$account_created" ]]; then userdel "$account" || result=1; fi
    exit "$result"
}
site_probe= gateway_pid= nginx_pid= account_created=
trap cleanup EXIT
trap 'echo "Deployment rehearsal failed at line $LINENO." >&2' ERR
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 0755 "$lab"
umask 077
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$account"
account_created=yes
install -d -m 0755 "$lab/releases" "$lab/releases/good" "$lab/releases/broken" "$lab/releases/broken/src"
install -d -m 0700 -o "$account" -g "$account" "$state"
cp -r -- "$source_dir/src" "$lab/releases/good/"
cp -r -- "$source_dir/node_modules" "$lab/releases/good/"
chmod -R a+rX "$lab/releases/good"
install -m 0644 "$source_dir/deploy/rehearsal-qq.mjs" "$lab/releases/good/src/rehearsal-qq.mjs"
printf 'process.exitCode = 1;\n' > "$lab/releases/broken/src/panel.ts"
chmod 0644 "$lab/releases/broken/src/panel.ts"
select_release() {
    ln -s -- "releases/$1" "$lab/current.next"
    mv -Tf -- "$lab/current.next" "$lab/current"
}
select_release good
cat > "$lab/pqbot.env" <<'ENV'
PANEL_PUBLIC_ORIGIN=https://panel.example.test
QQBOT_APP_ID=synthetic-app
QQBOT_APP_SECRET=synthetic-secret
ENV
sed -e "s/^User=pqbot$/User=$account/" -e "s/^Group=pqbot$/Group=$account/" \
    -e "s#^WorkingDirectory=.*#WorkingDirectory=$state#" \
    -e "s#^StateDirectory=.*#StateDirectory=$name#" \
    -e "s#^EnvironmentFile=.*#EnvironmentFile=$lab/pqbot.env#" \
    -e "s#^ExecStart=.*#ExecStart=$node --experimental-strip-types --import $lab/releases/good/src/rehearsal-qq.mjs $lab/current/src/panel.ts --with-qq#" \
    -e "/^\[Service\]$/a NetworkNamespacePath=/proc/$$/ns/net" \
    "$source_dir/deploy/pqbot.service" > "$unit"
(
    cd -- "$state"
    runuser -u "$account" -- "$node" --experimental-strip-types "$lab/current/src/panel.ts" --init
    runuser -u "$account" -- "$node" --experimental-strip-types --input-type=module - "$lab/current/src/memory.ts" <<'JS'
import { DatabaseSync } from "node:sqlite";
const { openMemberMemory } = await import(process.argv[2]);
openMemberMemory("memory.sqlite", new Set()).close();
const db = new DatabaseSync("memory.sqlite");
db.prepare("INSERT INTO member_preferences (member, kind, value, source, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run("example", "饮品", "绿茶", "synthetic", 0);
db.close();
JS
)
test "$(stat -c '%U:%a' "$state")" = "$account:700"
test "$(stat -c '%U:%a' "$state/credentials/panel.key")" = "$account:600"
test "$(stat -c '%U:%a' "$lab/pqbot.env")" = "root:600"
if runuser -u "$account" -- test -w "$lab/current/src/panel.ts"; then exit 1; fi

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=panel.example.test \
    -addext 'subjectAltName=DNS:panel.example.test,DNS:site.example.test' \
    -keyout "$lab/tls.key" -out "$lab/tls.crt" 2>"$lab/openssl.log"
cat > "$lab/nginx.conf" <<NGINX
pid $lab/nginx.pid;
error_log $lab/nginx-error.log;
events {}
http {
    access_log off;
    client_body_temp_path $lab/client;
    proxy_temp_path $lab/proxy;
    fastcgi_temp_path $lab/fastcgi;
    uwsgi_temp_path $lab/uwsgi;
    scgi_temp_path $lab/scgi;
    server {
        listen 443 ssl default_server;
        server_name site.example.test;
        ssl_certificate $lab/tls.crt;
        ssl_certificate_key $lab/tls.key;
        return 200 'sibling-site';
    }
    include $lab/panel.conf;
}
NGINX
sed -e "s#ssl_certificate .*#ssl_certificate $lab/tls.crt;#" \
    -e "s#ssl_certificate_key .*#ssl_certificate_key $lab/tls.key;#" \
    "$source_dir/deploy/nginx-panel.conf" > "$lab/panel.conf"
"$nginx" -t -p "$lab" -c "$lab/nginx.conf"
"$nginx" -p "$lab" -c "$lab/nginx.conf" -g 'daemon off;' & nginx_pid=$!
setpriv --reuid "$account" --regid "$account" --clear-groups \
    "$node" "$lab/releases/good/src/rehearsal-qq.mjs" & gateway_pid=$!

request() {
    curl -sS --max-time 3 --noproxy '*' --cacert "$lab/tls.crt" \
        --resolve panel.example.test:443:127.0.0.1 --resolve site.example.test:443:127.0.0.1 "$@"
}
panel=https://panel.example.test
gateway=http://127.0.0.1:18787
until_matches() {
    local expected=$1 actual
    shift
    for (( attempt=0; attempt<120; attempt++ )); do
        actual=$("$@" 2>/dev/null) && [[ "$actual" == "$expected" ]] && return 0
        sleep 0.1
    done
    echo "Expected $expected, got $actual" >&2
    return 1
}
status_code() { request -o /dev/null -w '%{http_code}' "$@"; }
site() { request https://site.example.test/; }
until_matches sibling-site site
(
    while true; do
        [[ $(site) == sibling-site ]] || { touch "$lab/site-unavailable"; exit 1; }
        sleep 0.05
    done
) & site_probe=$!
systemctl daemon-reload
systemctl start "$name.service"
until_matches 401 status_code "$panel/api/status"
test "$(status_code "$panel/api/inspection")" = 401
if request "$panel/" | grep -Eq '在线|离线|未配置'; then exit 1; fi
test "$(request -H 'Host: unknown.example.test' "$panel/")" = sibling-site
test "$(status_code -X POST -H 'Origin: https://site.example.test' "$panel/login")" = 403
test "$(status_code -H "Origin: $panel" -d 'key=wrong' "$panel/login")" = 401
login() {
    test "$(status_code -H "Origin: $panel" --data-urlencode "key@$state/credentials/panel.key" -c "$1" "$panel/login")" = 303
    awk '$6 == "pq_session" && $4 == "TRUE" && /^#HttpOnly_/ { found=1 } END { exit !found }' "$1"
}
status() { request -b "$lab/session" "$panel/api/status"; }
login "$lab/session"
until_matches '{"status":"online"}' status
test "$(status_code -b "$lab/session" "$panel/api/inspection")" = 200
persona=$(printf '示%.0s' {1..150})
test "$(status_code -H "Origin: $panel" --data 'core=synthetic&preferences=' "$panel/manage/persona")" = 403
test "$(status_code -b "$lab/session" -H "Origin: $panel" --data-urlencode "core=$persona" \
    --data 'preferences=' "$panel/manage/persona")" = 303
test "$(stat -c '%U:%a' "$state/data/panel-settings.json")" = "$account:600"
test "$(status_code -b "$lab/session" -X POST -H "Origin: $panel" "$panel/api/status")" = 403
ss -H -ltn 'sport = :8787' | awk '$4 == "127.0.0.1:8787" { n++ } END { exit n != 1 || NR != 1 }'
curl -fsS --noproxy '*' "$gateway/pause" >/dev/null
until_matches '{"status":"offline"}' status
curl -fsS --noproxy '*' "$gateway/resume" >/dev/null
until_matches '{"status":"online"}' status
test "$(curl -fsS --noproxy '*' "$gateway/sessions")" = '["READY","RESUMED"]'
echo 'HTTPS login, loopback, access controls and QQ READY → offline → RESUMED passed'

systemctl restart "$name.service"
until_matches 401 status_code -b "$lab/session" "$panel/api/status"
login "$lab/session"
until_matches '{"status":"online"}' status
test "$(curl -fsS --noproxy '*' "$gateway/sessions")" = '["READY","RESUMED","READY"]'
systemctl stop "$name.service"
tar -C / -cf "$lab/private.tar" "var/lib/$name" "run/$name/pqbot.env"
select_release broken
systemctl start "$name.service"
until_matches 502 status_code "$panel/"
until_matches 1 systemctl show -p ExecMainStatus --value "$name.service"
systemctl stop "$name.service"
select_release good
systemctl start "$name.service"
until_matches 401 status_code -b "$lab/session" "$panel/api/status"
login "$lab/session"
until_matches '{"status":"online"}' status
echo 'Service restart opened a new QQ session; failed release rolled back and required panel login'

systemctl stop "$name.service"
mv -- "$state" "$lab/state-before-restore"
rm -- "$lab/pqbot.env"
tar -C / -xf "$lab/private.tar"
test "$(stat -c '%U:%a' "$state/credentials/panel.key")" = "$account:600"
test "$(stat -c '%U:%a' "$lab/pqbot.env")" = "root:600"
cmp "$lab/state-before-restore/data/panel-settings.json" "$state/data/panel-settings.json"
systemctl start "$name.service"
until_matches 401 status_code -b "$lab/session" "$panel/api/status"
login "$lab/session"
until_matches '{"status":"online"}' status
test "$(status_code -b "$lab/session" -X POST -H "Origin: $panel" "$panel/logout")" = 303
test "$(status_code -b "$lab/session" "$panel/api/status")" = 401
runuser -u "$account" -- "$node" --input-type=module - "$state/memory.sqlite" <<'JS'
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true });
assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
assert.equal(db.prepare("SELECT value FROM member_preferences WHERE member = ?").get("example").value, "绿茶");
db.close();
JS
kill -0 "$site_probe"
test ! -e "$lab/site-unavailable"
echo 'Restored private configuration, panel key and SQLite row; sibling HTTPS site stayed available'
