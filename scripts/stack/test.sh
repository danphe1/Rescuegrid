#!/usr/bin/env bash
# Runs the API tests against the local stack started by up.sh.
cd "$(dirname "$0")/../.."
set -a; . .stack/env; set +a
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
exec "${DENO:-deno}" test --no-check --allow-net=127.0.0.1 --allow-env --allow-read tests/api "$@"
