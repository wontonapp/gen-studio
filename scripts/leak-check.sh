#!/usr/bin/env bash
# Public-repo leak gate for the working tree: private IPv4 and home paths.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
hits=0
scan() {
  local file=$1
  grep -nE '(^|[^0-9])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3})([^0-9]|$)' "$file" \
    | grep -vE '192\.0\.2\.|127\.0\.0\.1|0\.0\.0\.0' | sed "s|^|$file:|" | head -5
  grep -nE '/home/[A-Za-z0-9_-]+/|/Users/[A-Za-z0-9_-]+/' "$file" | sed "s|^|$file:|" | head -5
}
while IFS= read -r file; do
  case "$file" in
    package-lock.json|scripts/leak-check.sh|*/fixtures/*.json) continue ;;
  esac
  [ -f "$file" ] || continue
  out=$(scan "$file")
  if [ -n "$out" ]; then
    echo "$out"
    hits=1
  fi
done < <(git ls-files)
if [ "$hits" -ne 0 ]; then
  echo "leak-check: 命中内部地址/路径，换掉再推"
  exit 1
fi
echo "leak-check ok"
