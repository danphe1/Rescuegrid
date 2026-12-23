#!/usr/bin/env bash
# Fails when the tree shows signs of the November 2026 repository malware, or holds a secret.
# It knows those patterns only. It does not replace review.
set -uo pipefail
cd "$(dirname "$0")/.."
bad=0
report() { [ -z "$2" ] || { echo "FOUND $1:"; echo "$2" | cut -c1-160; bad=1; }; }
files() { git ls-files -z | grep -zv -e '^scripts/scan-tree.sh$' -e '^docs/SECURITY_AUDIT.md$' -e 'lock' ; }

report "editor task files (the malware started from one)" "$(git ls-files | grep -E '(^|/)\.vscode/(tasks|launch)\.json$')"
report "files named like the loader" "$(git ls-files | grep -E '(^|/)(init|service|startApi)$')"
# A real font never starts with text.
while IFS= read -r -d '' f; do
  case "$(head -c4 "$f" | od -An -tx1 | tr -d ' ')" in 00010000|74727565|4f54544f|774f4646|774f4632) ;; *) report "font that is not a font" "$f";; esac
done < <(git ls-files -z -- '*.ttf' '*.otf' '*.woff' '*.woff2')
report "code pushed out of view behind spaces" "$(files | xargs -0 grep -InE '[[:blank:]]{120,}[^[:blank:]]' -- 2>/dev/null)"
report "obfuscated loader" "$(files | xargs -0 grep -InE "global\[['\"][!_]|_0x[0-9a-f]{4,}|\bnode +init\b|fa-solid-700|eval\((atob|unescape|Buffer)" -- 2>/dev/null)"
report "install scripts in package.json" "$(git ls-files '*package.json' | xargs -r grep -nE '"(pre|post)?install"|"prepare"' 2>/dev/null)"
report "secret" "$(files | xargs -0 grep -InE 'sb_secret_[A-Za-z0-9_]{10}|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{30}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.' -- 2>/dev/null)"
report "keystore or environment file" "$(git ls-files | grep -E '\.(jks|keystore|p12|pem)$|(^|/)\.env($|\.local$|\.production$)')"
[ "$bad" = 0 ] && echo "tree scan: clean ($(git ls-files | wc -l) files)"
exit $bad
