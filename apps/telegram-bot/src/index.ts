import { Elysia } from "elysia"

import { env } from "@/bot/env"
import log from "@/bot/logger"
import { getVersionInfo, getVersionString } from "@ssau-schedule/shared/version"

import init_bot, { handleWebhookUpdate } from "@/bot/bot"
import { apiApp } from "./api"
import cors from "@elysiajs/cors"
import { api } from "./serverClient"
import type { Update } from "grammy/types"
import { initCrashGuard } from "./bot/crashGuard"

initCrashGuard()

let requestIdCounter = 0

const app = new Elysia()
  // .use(openapi())
  .use(
    cors({
      credentials: true,
    }),
  )
  .onRequest(({ request, set }) => {
    requestIdCounter += 1
    set.headers["x-request-id"] = requestIdCounter.toString()
    set.headers["x-request-time"] = Date.now().toString()
    const url = new URL(request.url)
    log.debug(
      `<- ${request.method.padEnd(5, " ")} ${url.pathname} ${url.searchParams}`,
      {
        user: requestIdCounter,
        tag: "API",
      },
    )
  })
  .onError(({ request, error, set, path, server, body, query, params }) => {
    const requestId = set.headers["x-request-id"]
    const e = {
      status: "status" in error ? error.status : "000",
      code: "code" in error ? error.code : "unknown",
    }
    log.error(
      `XX ${request.method.padEnd(5, " ")} ${path} - ${e.status}: ${e.code}`,
      {
        user: requestId,
        tag: "API",
        object: {
          request: {
            request,
            body,
            query,
            params,
          },
          error,
          ip: server?.requestIP(request),
        },
      },
    )
    if (
      env.SCHED_BOT_ADMIN_TGID &&
      env.NODE_ENV === "production" &&
      path.startsWith("/api/") // Ignore errors on non-API routes
    ) {
      void api.tasks
        .scheduleMessages.post([
          {
            chatId: env.SCHED_BOT_ADMIN_TGID.toString(),
            sendAt: new Date(),
            text: `(${requestId}) Error in request ${request.method} ${path}: ${JSON.stringify(error)}`,
            source: "ElysiaError",
            entities: [],
          },
        ])
        .catch((e: unknown) => {
          log.error("Failed to report request error to admin", {
            object: e instanceof Error ? e : String(e),
          })
        })
    }
  })
  .onAfterResponse(async ({ request, set }) => {
    const requestId = set.headers["x-request-id"]
    const requestStart = Number(set.headers["x-request-time"])
    const requestTime = Date.now() - requestStart
    const status = set.status ?? "unk"

    log.debug(`-> ${request.method[0]} ${status} – ${requestTime}ms`, {
      user: requestId,
      tag: "API",
    })
  })
  .get("/ok", () => "ok")
  .use(apiApp)

export type ScheduleTelegramBotApp = typeof app

async function resolveTlsMaterial(input: string): Promise<string> {
  const trimmed = input.trimStart()
  if (trimmed.startsWith("-----BEGIN")) {
    return input
  }

  return await Bun.file(input).text()
}

async function getTlsOptions() {
  const certSource = env.SCHED_BOT_TLS_CERT
  const keySource = env.SCHED_BOT_TLS_KEY

  if (typeof certSource !== "string" || typeof keySource !== "string") {
    return undefined
  }

  log.info("TLS configuration detected. Resolving certificate and key...", {
    tag: "Ely",
    user: "tls",
  })

  return {
    cert: await resolveTlsMaterial(certSource),
    key: await resolveTlsMaterial(keySource),
  }
}

function init_bot_webhook() {
  app.post(env.SCHED_BOT_WEBHOOK_PATH, async ({ body, headers, set }) => {
    if (!env.SCHED_BOT_USE_WEBHOOK) {
      set.status = 404
      return "Webhook mode is disabled"
    }

    if (env.SCHED_BOT_WEBHOOK_SECRET) {
      const headerSecret = headers["x-telegram-bot-api-secret-token"]
      if (headerSecret !== env.SCHED_BOT_WEBHOOK_SECRET) {
        log.warn(`Unauthorized request to webhook: invalid secret`, {
          tag: "Ely",
          user: "tg",
        })
        set.status = 401
        return "Unauthorized"
      }
    }

    await handleWebhookUpdate(body as Update)
    return "ok"
  })
}

async function start() {
  log.info("SSAU Schedule telegram bot starting", {
    user: "server",
    tag: "init",
    object: {
      version: getVersionString(),
      buildDate: getVersionInfo().buildDate,
      host: env.SCHED_HOST_NAME
    },
    objectPretty: true,
  })

  const tls = await getTlsOptions()

  app.listen(
    {
      port: env.SCHED_BOT_PORT,
      hostname: env.SCHED_BOT_HOST,
      ...(tls ? { tls } : {}),
    },
    () => {
      log.info(
        `Elysia server started at ${app.server?.hostname}:${app.server?.port}`,
        { tag: "init", user: "Elysia" },
      )
    },
  )

  init_bot_webhook()
  void init_bot()
  void connectionCheck({ sendOnline: true })
}

async function connectionCheck(opts: { sendOnline?: boolean } = {}) {
  let success = false
  while (!success) {
    const status = {
      url: api.health["~path"],
      data: null as unknown,
      err: null as Error | null
    }
    await api.health
      .get({
        headers: {
          "x-internal-api-secret": env.SCHED_SERVER_INTERNAL_API_SECRET,
        },
      })
      .then((res) => {
        success = res.data === "ok"
        status.data = res.data
      })
      .catch((err: Error) => {
        status.err = err
      })

    if (!success) {
      log.warn("Unable to connect to schedule server", {
        tag: "init",
        user: "Elysia",
        object: status,
      })
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  log.info("Successfully connected to schedule server", {
    tag: "init",
    user: "Elysia",
  })
  if (opts.sendOnline) {
    await api.botOnline.post(
      {
        version: getVersionString({ format: "long" }),
        host: env.SCHED_HOST_NAME
      },
      {
        headers: {
          "x-internal-api-secret": env.SCHED_SERVER_INTERNAL_API_SECRET,
        },
      },
    )
  }
}

void start()
