#!/usr/bin/env bash
# Scan every reachable commit for private IPv4 and home paths.
set -uo pipefail
if git log -p --all --format= | grep -nE '(^|[^0-9])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3})' | grep -vE '192\.0\.2\.|127\.0\.0\.1|0\.0\.0\.0'; then
  echo "leak-history: 历史里有内网 IP"
  exit 1
fi
if git log -p --all --format= | grep -nE '/home/[A-Za-z0-9_-]+/|/Users/[A-Za-z0-9_-]+/'; then
  echo "leak-history: 历史里有宿主路径"
  exit 1
fi
echo "leak-history ok"
