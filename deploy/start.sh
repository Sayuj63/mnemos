#!/usr/bin/env bash
# Tiny process supervisor for the Fly.io machine.
# Starts MongoDB, Qdrant and the MCP memory server in the background, then the web UI.
# If ANY of them dies, the script exits, the machine stops and Fly restarts it.
set -euo pipefail
DATA=${MNEMOS_DATA_DIR:-/data}
mkdir -p "$DATA/mongo" "$DATA/qdrant" "$DATA/logs"

wait_port() { for _ in $(seq 1 60); do nc -z 127.0.0.1 "$1" && return 0; sleep 0.5; done; echo "port $1 never opened"; exit 1; }

mongod --dbpath "$DATA/mongo" --bind_ip 127.0.0.1 --wiredTigerCacheSizeGB 0.25 --quiet \
       --logpath "$DATA/logs/mongod.log" --logappend &
QDRANT__STORAGE__STORAGE_PATH="$DATA/qdrant" QDRANT__SERVICE__HOST=127.0.0.1 \
QDRANT__TELEMETRY_DISABLED=true QDRANT__LOG_LEVEL=WARN qdrant &
wait_port 27017
wait_port 6333

python -m app.mcp_server &
wait_port 8765
echo "mongo, qdrant and MCP are up; starting the web UI"

uvicorn app.server:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*' &
wait -n
echo "a process exited; stopping the machine so Fly restarts it"
exit 1
