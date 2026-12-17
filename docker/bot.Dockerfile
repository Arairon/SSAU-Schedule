# syntax=docker/dockerfile:1
FROM oven/bun:1.3.5-alpine AS deps

WORKDIR /app

COPY package.json bun.lock ./
COPY apps/client/package.json ./apps/client/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY apps/telegram-relay/package.json ./apps/telegram-relay/package.json
COPY apps/telegram-bot/package.json ./apps/telegram-bot/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json

RUN bun install --frozen-lockfile

# Reuse the deps stage so the workspace install is shared.
FROM deps AS bot_builder

ARG GIT_COMMIT_SHA
ARG GIT_BRANCH

ENV GIT_COMMIT_SHA=${GIT_COMMIT_SHA}
ENV GIT_BRANCH=${GIT_BRANCH}

WORKDIR /app

COPY apps/telegram-bot ./apps/telegram-bot
COPY apps/server ./apps/server
COPY packages/shared ./packages/shared
COPY packages/contracts ./packages/contracts

RUN bun run prebuild

WORKDIR /app/apps/telegram-bot
RUN bun run build

FROM oven/bun:1.3.5-alpine AS runner

RUN apk add --no-cache dumb-init

WORKDIR /app

ENV NODE_ENV=production
ENV TZ=Europe/Samara
ENV SCHED_BOT_PORT=3000

COPY --from=bot_builder /app/apps/telegram-bot/dist ./dist

# /app/data is where the bot creates its sqlite database at runtime.
RUN mkdir -p /app/log /app/data && chown -R bun:bun /app

USER bun

EXPOSE 3002

ENTRYPOINT ["dumb-init", "--"]
CMD ["bun", "dist/index.js"]
