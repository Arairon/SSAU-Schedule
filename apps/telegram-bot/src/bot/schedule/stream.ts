import log from "@/bot/logger"
import { api } from "@/bot/serverClient"

/**
 * The server streams progress updates while fetching/generating the schedule
 * image and finishes with the full payload. Everything about consuming that
 * stream lives here — including the elysia#1559 workaround.
 *
 * See also: https://github.com/elysiajs/elysia/issues/1559
 */

export type TimetableWithImageData =
  | Awaited<ReturnType<typeof api.teacher.schedule.image.get>>["data"]
  | Awaited<ReturnType<typeof api.schedule.image.get>>["data"]

export type ScheduleImageQuery = {
  userId: number
  week: number
  groupId?: number
  teacherId?: number
  stylemap: string
  forceUpdate: boolean
}

export type ScheduleStreamUpdate = (text: string) => void

/**
 * Request a schedule image from the server and consume its progress stream.
 *
 * Returns the final payload (or null if the stream never delivered one — the
 * caller decides whether that is fatal, so that an `error` state received
 * mid-stream can still surface in the catch/caption logic, like the original
 * inline implementation did) plus any error text collected along the way.
 *
 * Throws on request-level failures (API error, empty response, error code).
 */
export async function streamTimetableImage(opts: {
  teacherMode: boolean
  userId: number
  query: ScheduleImageQuery
  onUpdate: ScheduleStreamUpdate
}): Promise<{ timetableData: TimetableWithImageData; error: string }> {
  const endpoint = opts.teacherMode
    ? api.teacher.schedule.image.stream
    : api.schedule.image.stream

  let timetableData: TimetableWithImageData = null
  let error = ""

  // The two endpoints share the query shape except that the teacher endpoint
  // requires teacherId. The original code satisfied both with a single
  // literal via a `!`-assertion; reproduce that here.
  // type checker is refusing number|undefined and yet ?? undefined is acceptable
  const query = {
    ...opts.query,
    teacherId: opts.query.teacherId! ?? undefined,
  }

  const { data, error: reqError } = await endpoint.get({ query })
  if (reqError) {
    throw new Error(`API error: ${JSON.stringify(reqError)}`)
  }
  if (!data) throw new Error("No data received from API")
  if ("code" in data) {
    throw new Error(`API error ${data.code}: ${data.response}`)
  }

  // log.debug(`Started receiving schedule stream`, { user: opts.userId })

  for await (const rawchunk of data) {
    // TODO: remove this mess. See https://github.com/elysiajs/elysia/issues/1559
    const chunk = (rawchunk as unknown as { data: typeof rawchunk }).data
    if ("state" in chunk) {
      let text = ""
      const { state, message } = chunk
      switch (state) {
        case "updatingTeacher":
          text = message ?? ""
          if (opts.teacherMode) {
            text += `\nРасписания для преподавателей могут обновляться довольно медленно.\nПожалуйста, подождите`
          }
          break
        case "updatingWeek":
          text = "Обновление расписания..."
          if (opts.teacherMode) {
            text += `\nРасписания для преподавателей могут обновляться довольно медленно.\nПожалуйста, подождите`
          }
          break
        case "generatingTimetable":
          // text = "Генерация расписания...";
          // ignored
          break
        case "generatingImage":
          // text = "Создание изображения...";
          // ignored
          break
        case "error":
          error = message ?? "Произошла ошибка при получении расписания."
          break // prevent updateTempMsg
      }
      if (text) {
        log.debug(`Schedule stream update: '${state}': "${message ?? ""}"`, {
          user: opts.userId,
        })
        opts.onUpdate(text)
      }
    } else {
      timetableData = chunk
    }
  }

  return { timetableData, error }
}
