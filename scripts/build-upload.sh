#!/usr/bin/env bash
# Builds the web app as a ZIP for normal web hosting (cPanel, WHM, Hostinger).
# Usage: VITE_SUPABASE_URL=... VITE_SUPABASE_PUBLISHABLE_KEY=... scripts/build-upload.sh out.zip
set -euo pipefail
: "${VITE_SUPABASE_URL:?}" "${VITE_SUPABASE_PUBLISHABLE_KEY:?}" "${1:?}"
out=$(realpath -m "$1"); cd "$(dirname "$0")/../web"
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
npm run -s build -- --outDir "$dir" --emptyOutDir
cp hosting/.htaccess "$dir/"
grep -rqF "$VITE_SUPABASE_URL" "$dir/assets" || { echo "The build does not contain the server address" >&2; exit 1; }
rm -f "$out"; (cd "$dir" && zip -qr -X "$out" .)
unzip -l "$out"
