# syntax=docker/dockerfile:1
FROM node:20-alpine

ENV NODE_ENV=production \
    PORT=1808 \
    TERMINAL_ENABLED=false \
    ARUGEN_DATA_DIR=/var/lib/arugen

WORKDIR /app

# Dependensi dulu (layer cache): hanya file manifest yang berubah -> rebuild jarang.
# node-pty butuh python3+make+g++ untuk node-gyp; build-base dihapus lagi setelahnya.
COPY package.json package-lock.json ./
RUN apk add --no-cache python3 make g++ \
 && npm ci --omit=dev --no-audit --no-fund \
 && apk del python3 make g++ \
 && npm cache clean --force

COPY server.js ./
COPY routes ./routes
COPY services ./services
COPY public ./public

RUN mkdir -p /var/lib/arugen && chown -R node:node /var/lib/arugen
USER node

EXPOSE 1808
CMD ["node", "server.js"]
