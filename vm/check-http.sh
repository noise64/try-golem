#!/usr/bin/env bash
# Requests every HTTP route of the deployed app from a server on this machine.
set -euo pipefail
get() { curl -sS -H 'Host: counter.localhost:9006' -w '\n<%{http_code} %{content_type}>\n' "$@"; }
base=http://127.0.0.1:9006
get -X POST $base/counters/check/increment; get $base/counters/check/value
get $base/app | head -3; get $base/app/assets/style.css | tail -2; get $base/app/about; get $base/app/missing
get -N $base/app/ticks
