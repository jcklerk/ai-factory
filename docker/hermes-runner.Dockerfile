FROM nousresearch/hermes-agent:latest

USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    jq \
    && rm -rf /var/lib/apt/lists/*

# Isolated runtime workspace (credentials injected strictly per-run via env vars)
WORKDIR /workspace
