import type { User } from "@/server/generated/prisma/client"
import { getWeek } from "@/server/lib/week"
import log from "@/server/logger"
import { formatBigInt } from "@ssau-schedule/shared/utils"
import { getTimetableWithImage } from "./userRequests"

export async function pregenerateImagesForUser(
  user: User,
  week: number,
  count?: number,
  opts?: { groupId?: number; year?: number; loggingTag?: string },
) {
  const startTime = process.hrtime.bigint()
  const requestedCount = count ?? 1
  const direction = requestedCount < 0 ? -1 : 1
  const totalToGenerate = Math.abs(requestedCount)
  const startingWeek = Math.max(1, week)
  let generatedCount = 0

  log.info(
    `Pregenerating #${startingWeek}: ${requestedCount} images for user.`,
    {
      user: user.id,
      tag: opts?.loggingTag,
    },
  )
  for (let i = 0; i < totalToGenerate; i++) {
    const weekNumber = startingWeek + i * direction
    if (weekNumber < 1) break

    const week = await getWeek(user, weekNumber, {
      groupId: opts?.groupId,
      year: opts?.year,
    })
    await getTimetableWithImage(
      user,
      week.number,
      Object.assign({}, opts, { ignoreUpdate: true }),
    )
    generatedCount += 1
  }
  const endTime = process.hrtime.bigint()
  log.info(
    `Pregenerated #${startingWeek}: ${generatedCount}/${totalToGenerate} images for user. Took: ${formatBigInt(endTime - startTime)}ns`,
    { user: user.id, tag: opts?.loggingTag },
  )
}
