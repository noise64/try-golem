#!/usr/bin/env bash
# usage: prepare-app.sh <work-dir>
# Builds app/ with the x86_64 Golem release, deploys it to a fresh local server, opens the REPL once so its packages
# are installed, and leaves the server's data and the app in <work-dir>. Both must be at the paths they have in the VM.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); work=$(mkdir -p "$1" && cd "$1" && pwd); . "$here/versions.env"
app=/opt/try-golem/app
golem=$work/golem-x86_64
[ -x "$golem" ] || curl -fsSL -o "$golem" "https://github.com/golemcloud/golem/releases/download/v$GOLEM_VERSION/golem-x86_64-unknown-linux-gnu"
echo "$GOLEM_X86_64_SHA256  $golem" | sha256sum -c --quiet; chmod +x "$golem"
[ -w /opt/try-golem ] || { sudo mkdir -p /opt/try-golem; sudo chown "$(id -u)" /opt/try-golem; }
rm -rf "$app" "$work/data" "$work/home" "$work/ports.json"; cp -a "$here/../app" "$app"; rm -rf "$app/golem-temp"
mkdir -p "$work/bin" "$work/home"; ln -sf "$golem" "$work/bin/golem"
# No credentials reach the build, and npm packages run no install scripts.
clean() { env -i HOME="$work/home" PATH="$work/bin:$(dirname "$(readlink -f "$(command -v node)")"):$(dirname "$(command -v npm)"):/usr/bin:/bin" TERM=dumb NO_COLOR=1 npm_config_ignore_scripts=true "$@"; }
clean golem server run --yes --data-dir "$work/data" --ports-file "$work/ports.json" >"$work/server.log" 2>&1 &
server=$!; trap 'kill $server 2>/dev/null || true' EXIT
for _ in $(seq 180); do curl -sf http://127.0.0.1:9881/healthcheck >/dev/null && break; kill -0 $server; sleep 0.5; done
cd "$app"
clean golem deploy --yes
clean golem repl --yes --script 'console.log("repl ready")'
if [ -n "${CHECK:-}" ]; then
  "$CHECK"
  clean golem agent delete --yes 'CounterAgent("check")'   # the check's own agent does not belong in the demo
fi
kill $server; wait $server 2>/dev/null || true; trap - EXIT
rm -rf "$work/data/blobs/compilation_cache"   # x86_64 code; the VM compiles its own
