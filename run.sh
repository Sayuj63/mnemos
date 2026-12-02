#!/usr/bin/env bash
# Start Qdrant (native binary), make sure MongoDB is up, start the MCP memory server, then Mnemos on http://localhost:8000
set -e
cd "$(dirname "$0")"

if ! curl -s -m 2 localhost:6333 >/dev/null; then
  if [ ! -x bin/qdrant ]; then
    echo "Downloading Qdrant…"; mkdir -p bin
    arch=$( [ "$(uname -m)" = "arm64" ] && echo aarch64 || echo x86_64 )
    curl -sL "https://github.com/qdrant/qdrant/releases/download/v1.20.0/qdrant-${arch}-apple-darwin.tar.gz" | tar xz -C bin
  fi
  mkdir -p data/qdrant
  (cd data/qdrant && QDRANT__STORAGE__STORAGE_PATH=./storage QDRANT__TELEMETRY_DISABLED=true nohup ../../bin/qdrant > ../qdrant.log 2>&1 &)
  sleep 2
fi
echo "Qdrant:  $(curl -s localhost:6333 | head -c 80)"

if ! nc -z localhost 27017 2>/dev/null; then
  echo "Starting MongoDB…"; brew services start mongodb-community >/dev/null || true; sleep 2
fi
echo "MongoDB: $(nc -z localhost 27017 && echo up || echo DOWN)"

[ -d .venv ] || { python3.12 -m venv .venv && .venv/bin/pip install -q -r requirements.txt; }
# MCP memory server (the LangChain agent reaches memory through it). Stopped together with the web server.
if ! nc -z 127.0.0.1 8765 2>/dev/null; then
  .venv/bin/python -m app.mcp_server > data/mcp.log 2>&1 &
  MCP_PID=$!
  trap 'kill $MCP_PID 2>/dev/null' EXIT INT TERM
  for i in $(seq 1 30); do nc -z 127.0.0.1 8765 2>/dev/null && break; sleep 1; done
fi
echo "MCP:     $(nc -z 127.0.0.1 8765 2>/dev/null && echo 'up at http://127.0.0.1:8765/mcp' || echo DOWN)"

echo "Mnemos:  http://localhost:8000"
.venv/bin/uvicorn app.server:app --port 8000 "$@"
