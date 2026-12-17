import { env } from "@/bot/env"
import log from "@/bot/logger"
import { getVersionString } from "@ssau-schedule/shared/version"

// Minimum interval between admin notifications, to avoid spamming on bursts.
const NOTIFY_COOLDOWN_MS = 30_000
let lastNotifyAt = 0

function formatError(reason: unknown): string {
  if (reason instanceof Error) {
    return `${reason.name}: ${reason.message}\n${reason.stack ?? "Stack unavailable"}`
  }
  try {
    return JSON.stringify(reason)
  } catch {
    return String(reason)
  }
}

async function notifyAdmin(kind: string, reason: unknown): Promise<void> {
  if (!env.SCHED_BOT_ADMIN_TGID || env.NODE_ENV !== "production") return
  const now = Date.now()
  if (now - lastNotifyAt < NOTIFY_COOLDOWN_MS) return
  lastNotifyAt = now
  try {
    const { bot } = await import("@/bot/bot")
    await bot.api.sendMessage(
      env.SCHED_BOT_ADMIN_TGID,
      `⚠️ Бот словил ${kind}, но продолжил работу (подробности в логах, тег crashGuard).\nВерсия: ${getVersionString()}\nХост: ${env.SCHED_HOST_NAME}\n\n${formatError(reason).slice(0, 3500)}`,
    )
  } catch (e) {
    log.error("Failed to notify admin about unhandled error", {
      tag: "crashGuard",
      object: e instanceof Error ? e : String(e),
    })
  }
}

export function initCrashGuard(): void {
  process.on("unhandledRejection", (reason) => {
    log.error("Unhandled promise rejection (suppressed, process kept alive)", {
      tag: "crashGuard",
      object: reason instanceof Error ? reason : String(reason),
    })
    notifyAdmin("unhandled rejection", reason).catch(() => {
      /* never let the guard itself crash the process */
    })
  })

  // An uncaught exception leaves the process in an undefined state, so unlike
  // rejections we notify the admin and then exit, letting systemd restart us.
  process.on("uncaughtException", (error) => {
    log.error("Uncaught exception (notifying admin and exiting)", {
      tag: "crashGuard",
      object: error,
    })
    notifyAdmin("uncaught exception", error)
      .catch(() => {
        /* never let the guard itself crash the process */
      })
      .finally(() => process.exit(1))
    setTimeout(() => process.exit(1), 5_000).unref()
  })
}
