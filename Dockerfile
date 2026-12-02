# Mnemos on Fly.io: one machine runs MongoDB, Qdrant, the MCP memory server and the web UI.
FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    MNEMOS_DATA_DIR=/data MNEMOS_MODEL_DIR=/opt/models MNEMOS_PUBLIC=1 \
    QDRANT_URL=http://127.0.0.1:6333 MONGO_URI=mongodb://127.0.0.1:27017

# MongoDB server (procedural memory) from the official MongoDB apt repo + Qdrant server (semantic memory).
RUN apt-get update && apt-get install -y --no-install-recommends curl gnupg ca-certificates netcat-openbsd \
 && curl -fsSL https://pgp.mongodb.com/server-7.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-7.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/mongodb-7.gpg] http://repo.mongodb.org/apt/debian bookworm/mongodb-org/7.0 main" \
      > /etc/apt/sources.list.d/mongodb-org-7.0.list \
 && apt-get update && apt-get install -y --no-install-recommends mongodb-org-server \
 && curl -fsSL https://github.com/qdrant/qdrant/releases/download/v1.20.0/qdrant-x86_64-unknown-linux-musl.tar.gz \
      | tar xz -C /usr/local/bin \
 && apt-get purge -y gnupg && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt requirements.lock ./
RUN pip install -r requirements.txt -c requirements.lock

# Bake the embedding model into the image so the first chat doesn't download it.
RUN python -c "from fastembed import TextEmbedding; TextEmbedding('BAAI/bge-small-en-v1.5', cache_dir='/opt/models')"

COPY app ./app
COPY static ./static
COPY eval ./eval
COPY deploy/start.sh ./deploy/start.sh
RUN chmod +x deploy/start.sh

EXPOSE 8000
CMD ["./deploy/start.sh"]
