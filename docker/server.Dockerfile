# syntax=docker/dockerfile:1
FROM oven/bun:1.3.5-alpine AS deps

WORKDIR /app

# The app never uses a bundled Chrome (it talks to a browserless instance or
# SCHED_SERVER_CHROME_PATH), so keep puppeteer from pulling one during install.
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

COPY package.json bun.lock ./
COPY apps/client/package.json ./apps/client/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/telegram-relay/package.json ./apps/telegram-relay/package.json
COPY apps/telegram-bot/package.json ./apps/telegram-bot/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json

RUN bun install --frozen-lockfile

FROM oven/bun:1.3.5-alpine AS builder

ARG GIT_COMMIT_SHA
ARG GIT_BRANCH

ENV GIT_COMMIT_SHA=${GIT_COMMIT_SHA}
ENV GIT_BRANCH=${GIT_BRANCH}

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/client/node_modules ./apps/client/node_modules
COPY --from=deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=deps /app/apps/telegram-relay/node_modules ./apps/telegram-relay/node_modules
COPY --from=deps /app/apps/telegram-bot/node_modules ./apps/telegram-bot/node_modules
COPY --from=deps /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=deps /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY apps apps
COPY packages packages
COPY bun.lock package.json ./

# Build-time dummy: prisma.config.ts resolves SCHED_SERVER_DATABASE_URL while
# `prisma generate` runs as part of the server build; no DB is reachable here.
ENV SCHED_SERVER_DATABASE_URL=localhost

ARG VITE_BOT_USERNAME
ENV VITE_BOT_USERNAME=${VITE_BOT_USERNAME}

# Root build script = prebuild + client build + server build, and the server
# build itself runs `prisma generate` and bundles everything into dist/.
RUN bun run build

FROM oven/bun:1.3.5-alpine AS server_runner

RUN apk add --no-cache dumb-init

WORKDIR /app

ENV NODE_ENV=production
ENV TZ=Europe/Samara
ENV SCHED_SERVER_PORT=3000

# Minimal, lockfile-pinned install of the prisma CLI (plus dotenv, which
# prisma.config.ts imports). Used for `migrate deploy` at container start.
# See docker/prisma-runner/package.json.
COPY docker/prisma-runner/package.json docker/prisma-runner/bun.lock ./
RUN bun install --production --frozen-lockfile

# The server bundle (apps/server/dist) is fully self-contained, so no
# workspace sources or node_modules are needed at runtime.
COPY --from=builder --chown=bun:bun /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder --chown=bun:bun /app/apps/server/prisma.config.ts ./apps/server/prisma.config.ts
COPY --from=builder --chown=bun:bun /app/apps/server/prisma ./apps/server/prisma
COPY --from=builder --chown=bun:bun /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=bun:bun /app/apps/client/dist ./public

RUN mkdir -p /app/log && chown bun:bun /app/log

USER bun

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]
CMD ["sh", "-c", "\
  cd /app/apps/server && \
  bun --no-install /app/node_modules/prisma/build/index.js migrate deploy --schema ./prisma/schema.prisma && \
  bun dist/index.js"]
