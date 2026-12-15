import type { Context } from "../types"

/**
 * Two staggered guards prevent concurrent schedule updates:
 * 1. A per chat:user map lock — any active update blocks new ones outright.
 * 2. A 30 second session timestamp — catches updates racing across
 *    processes/restarts (the map is in-memory only).
 *
 * Both mechanisms historically behave slightly differently; they are kept
 * separate on purpose. Do not unify.
 */
const activeScheduleUpdates = new Map<string, number>()

function sessionKeyFor(ctx: Context) {
  return `${ctx.chat?.id ?? "no-chat"}:${ctx.from?.id ?? "no-user"}`
}

export type ScheduleUpdateLock = {
  sessionKey: string
  startedAt: number
}

/**
 * Acquire the schedule update lock for this chat/user.
 * - "busy": an update is already in flight (caller should tell the user to
 *   wait). The stale session timestamp is cleared, like the original inline
 *   guards did.
 * - null: update has no ctx.from — nothing to do.
 * - lock: acquired; release it with releaseScheduleUpdateLock in a finally.
 */
export function tryAcquireScheduleUpdateLock(
  ctx: Context,
): ScheduleUpdateLock | "busy" | null {
  const sessionKey = sessionKeyFor(ctx)

  const activeUpdateAt = activeScheduleUpdates.get(sessionKey)
  if (activeUpdateAt) {
    ctx.session.startedScheduleUpdateAt = null
    return "busy"
  }

  const existingUpdateAt = ctx.session.startedScheduleUpdateAt
  if (existingUpdateAt && Date.now() - existingUpdateAt < 30_000) {
    ctx.session.startedScheduleUpdateAt = null
    return "busy"
  }

  if (!ctx.from) return null

  const startedAt = Date.now()
  activeScheduleUpdates.set(sessionKey, startedAt)
  ctx.session.startedScheduleUpdateAt = startedAt
  return { sessionKey, startedAt }
}

/** Release the lock in a finally block. Safe against stolen locks. */
export function releaseScheduleUpdateLock(
  ctx: Context,
  lock: ScheduleUpdateLock,
) {
  if (activeScheduleUpdates.get(lock.sessionKey) === lock.startedAt) {
    activeScheduleUpdates.delete(lock.sessionKey)
  }
  ctx.session.startedScheduleUpdateAt = null
}
