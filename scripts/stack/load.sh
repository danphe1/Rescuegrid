#!/usr/bin/env bash
# Load check against the local stack started by up.sh. PHONES and LOAD_SECONDS change its size.
cd "$(dirname "$0")/../.."
set -a; . .stack/env; set +a
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
exec "${DENO:-deno}" run --no-check --allow-net=127.0.0.1 --allow-env --allow-read tests/load/load.ts
