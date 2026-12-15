import log from "@/server/logger"
import { formatBigInt } from "@ssau-schedule/shared/utils"
import { db } from "@/server/db"
import { botApi } from "@/server/lib/botApiClient"

/** Daily 0 AM job: purge stale week images and sent messages. */
export async function dailyCleanup() {
  const weekAgo = new Date(Date.now() - 604800_000)

  log.info(`Started daily cleanup`, { user: "dailyCleanup" })

  const results: number[] = []

  results.push(
    (await db.weekImage.deleteMany({ where: { validUntil: { lt: weekAgo } } }))
      .count,
  )
  results.push(
    (
      await db.scheduledMessage.deleteMany({
        where: { wasSentAt: { lt: weekAgo } },
      })
    ).count,
  )
  results.push(
    (
      await db.userRefreshToken.deleteMany({
        where: {
          OR: [{ revokedAt: { lt: weekAgo } }, { expiresAt: { lt: weekAgo } }],
        },
      })
    ).count,
  )
  // results.push(
  //   (await db.userIcs.deleteMany({ where: { updatedAt: { lt: weekAgo } } }))
  //     .count,
  // );
  // results.push(
  //   (await db.groupIcs.deleteMany({ where: { updatedAt: { lt: weekAgo } } }))
  //     .count,
  // );
  // results.push(
  //   (await db.lesson.deleteMany({ where: { validUntil: { lt: weekAgo } } }))
  //     .count,
  // )

  log.info(`Cleanup complete: ${results.join(", ")} (im, msg, rt)`, {
    user: "dailyCleanup",
  })
}

/** Daily 4 AM job: upload week images that have no Telegram file_id yet. */
export async function uploadWeekImagesWithoutTgId() {
  const startedAtMs = Date.now()
  let total = 0
  let uploaded = 0
  let failed = 0
  let lastProcessedId = 0
  let totalImageMs = 0

  log.info(`Starting uploadWeekImagesWithoutTgId`, {
    user: "uploadWeekImagesWithoutTgId",
  })

  while (true) {
    const weekImages = await db.weekImage.findMany({
      where: { tgId: null, id: { gt: lastProcessedId } },
      orderBy: { id: "asc" },
      take: 100,
    })

    if (weekImages.length === 0) {
      break
    }

    total += weekImages.length
    lastProcessedId = weekImages[weekImages.length - 1].id

    for (const weekImage of weekImages) {
      const imageStartedAtMs = Date.now()

      try {
        const uploadedImage = await botApi.images
          .post([
            {
              ...weekImage,
              caption: `preupload of #${weekImage.id}\n${weekImage.timetableHash}/${weekImage.stylemap}`,
            },
          ])
          .then((res) => res.data?.[0])
        if (!uploadedImage?.success) {
          log.error(
            `Failed to upload for next week notification. ${uploadedImage ? "Response: " + JSON.stringify(uploadedImage) : "No response from bot"}`,
            { user: "uploadWeekImagesWithoutTgId" },
          )
        }

        if (uploadedImage?.success) {
          uploaded += 1
          await db.weekImage.update({
            where: { id: weekImage.id },
            data: { tgId: uploadedImage.tgId },
          })
        }
        const elapsedMs = Date.now() - imageStartedAtMs
        totalImageMs += elapsedMs
        // log.debug(
        //   `WeekImage #${weekImage.id}: uploaded in ${formatBigInt(elapsedMs)}ms using ${uploadedImage.mode}`,
        //   {
        //     user: "uploadWeekImagesWithoutTgId",
        //   },
        // );
      } catch (error) {
        failed += 1
        const elapsedMs = Date.now() - imageStartedAtMs
        totalImageMs += elapsedMs
        log.error(
          `WeekImage #${weekImage.id}: failed in ${formatBigInt(elapsedMs)}ms. Error: ${String(error)}`,
          { user: "uploadWeekImagesWithoutTgId" },
        )
      }
    }
  }

  const totalWallMs = Date.now() - startedAtMs
  const avgImageMs = total > 0 ? Math.round(totalImageMs / total) : 0

  if (total === 0) {
    log.debug("No week images without tgId found", {
      user: "uploadWeekImagesWithoutTgId",
    })
    return {
      total: 0,
      uploaded: 0,
      failed: 0,
      totalWallMs,
      totalImageMs,
      avgImageMs,
    }
  }

  log.info(
    `Week image upload complete. uploaded=${uploaded}, failed=${failed}, total=${total}, totalWallMs=${totalWallMs}, totalImageMs=${totalImageMs}, avgImageMs=${avgImageMs}`,
    { user: "uploadWeekImagesWithoutTgId" },
  )

  return { total, uploaded, failed, totalWallMs, totalImageMs, avgImageMs }
}
