#!/usr/bin/env bash
cd "$(dirname "$0")/../.."
[ -f .stack/gateway.pid ] && kill "$(cat .stack/gateway.pid)" 2>/dev/null
rm -f .stack/gateway.pid
docker rm -f rg-db rg-rest rg-auth >/dev/null 2>&1
exit 0
