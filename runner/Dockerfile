# The machine a site runs in when Front Matter is online: one per person and site.
FROM node:24-bookworm-slim

# git and tar for the working copy, python and a compiler for npm packages that build
# themselves, and what a headless Chrome needs for scripts that make images with Puppeteer.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git python3 make g++ chromium fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

ARG HUGO_VERSION=0.152.2
ARG TARGETARCH=amd64
RUN curl -fsSL "https://github.com/gohugoio/hugo/releases/download/v${HUGO_VERSION}/hugo_extended_${HUGO_VERSION}_linux-${TARGETARCH}.tar.gz" | tar -xz -C /usr/local/bin hugo

# Yarn is already in the Node image.
RUN npm install --global pnpm@10

RUN mkdir /workspace && chown node:node /workspace
COPY server.mjs /runner/server.mjs

USER node
# Puppeteer uses the Chromium above instead of downloading its own for every site.
ENV HOME=/home/node PUPPETEER_SKIP_DOWNLOAD=true PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
EXPOSE 8080 8081
CMD ["node", "/runner/server.mjs"]
