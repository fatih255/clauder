#!/bin/sh
# Re-record the README pictures. Needs Docker. Run from the repo root:
#
#   sh docs/demo/record.sh                       # all of them
#   sh docs/demo/record.sh docs/demo/menu.tape   # only the ones named
#
# The recordings use stand-in `claude` and `codex` commands (docs/demo/stand-ins), so no
# account, token or login of yours is needed or shown.
set -e

docker build -q -t agentseat-vhs - <<'DOCKER'
FROM ghcr.io/charmbracelet/vhs
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm ca-certificates git \
 && rm -rf /var/lib/apt/lists/*
DOCKER

# Docker Desktop on Windows wants C:\... paths; Git Bash gives /c/...
hostpath() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }

[ $# -gt 0 ] || set -- docs/demo/*.tape
for tape in "$@"; do
  # MSYS_NO_PATHCONV keeps Git Bash on Windows from rewriting the container paths
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(hostpath "$PWD"):/src" -w /src agentseat-vhs "$tape"
done
