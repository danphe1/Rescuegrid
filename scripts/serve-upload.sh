#!/usr/bin/env bash
# Serves the ZIP of build-upload.sh with Apache on http://127.0.0.1:8080, as shared hosting would. For tests.
set -euo pipefail
dir=$(mktemp -d); unzip -q "$1" -d "$dir"; chmod -R a+rX "$dir"
docker rm -f rg-upload >/dev/null 2>&1 || true
# The browser sees 127.0.0.1 as secure. The header stands for the HTTPS of a real host.
docker run -d --name rg-upload -p 127.0.0.1:8080:80 -v "$dir:/usr/local/apache2/htdocs:ro" httpd:2.4-alpine sh -c '
  sed -i -e "s/#\(LoadModule rewrite_module\)/\1/" -e "s/AllowOverride None/AllowOverride All/" conf/httpd.conf
  [ "${PLAIN:-}" ] || echo "RequestHeader set X-Forwarded-Proto https early" >> conf/httpd.conf
  exec httpd-foreground' >/dev/null
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:8080/ && exit 0; sleep 0.25; done
docker logs rg-upload; exit 1
