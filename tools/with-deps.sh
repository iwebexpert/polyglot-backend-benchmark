#!/bin/sh
# Runs a command in the toolbox container after making sure the npm workspaces are
# installed for Linux. node_modules live in Docker volumes, never in the host tree.
set -e
hash=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$hash" ]; then
  npm ci --no-audit --no-fund --loglevel=error
  echo "$hash" > node_modules/.lock-hash
fi
exec "$@"
