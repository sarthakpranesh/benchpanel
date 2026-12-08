# syntax=docker/dockerfile:1

# Multi-arch base: linux/amd64 and linux/arm64 are both published.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    BENCHPANEL_DATA_DIR=/data

# HumanEval executes candidate Python, so python3 is a runtime dependency.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# benchpanel has no runtime npm dependencies today; install from the lockfile so
# any future runtime dependency ships automatically. Dev-only packages stay out.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force

COPY server.js ./
COPY src ./src
COPY public ./public
COPY vendor ./vendor
COPY providers.example.json ./providers.json

RUN mkdir -p /data && chown -R node:node /app /data
USER node

VOLUME ["/data"]
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4173)+'/api/state').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
