import { retrieveRawInitData } from "@tma.js/sdk-react"
import { treaty } from "@elysiajs/eden"
import type { Timetable } from "@ssau-schedule/shared/timetable"
import type { ScheduleServerApp } from "@ssau-schedule/server/src/index"
import type { CustomizationData } from "@/client/lib/types"

function safeGetInitData() {
  try {
    return retrieveRawInitData()
  } catch (e) {
    return null
  }
}

function getAuthHeader() {
  const initData = safeGetInitData()
  if (initData) {
    return `tma ${initData}`
  }
  return window.localStorage.getItem("auth-token") || ""
}

const app = treaty<ScheduleServerApp>(window.location.origin, {
  headers: {
    authorization: getAuthHeader(),
  },
  fetch: {
    credentials: "include",
  },
})

export const serverApi = app
export const api = app.api

export async function getSchedule({
  week,
  group,
  groupId,
  teacherId,
}: {
  week?: number
  group?: string
  groupId?: number
  teacherId?: number
}) {
  const res = await api.v0.schedule.get({
    query: {
      week: week ?? 0,
      group,
      groupId,
      teacherId,
    },
  })

  if (res.status !== 200) {
    throw new Error("Failed to fetch schedule: " + res)
  }

  // Teacher timetables share the days/week shape but lack weekId/groupId,
  // so the server returns a union; the viewer only needs the common parts.
  return res.data as unknown as Timetable
}

export type SearchResult = { id: number; name: string; type: "group" | "teacher" }

export async function searchGroupsAndTeachers({ query }: { query: string }) {
  const req = await api.v0.search.get({
    headers: { authorization: getAuthHeader() },
    query: { query },
  })

  if (req.status !== 200) {
    throw new Error("Search failed: " + req)
  }

  return req.data ?? []
}

export async function getCurrentUser() {
  // Evaluate the auth header at call time: the treaty client's headers are
  // frozen at module load, so a token stored later (e.g. on /login) would
  // otherwise never be picked up until a full page reload.
  const req = await api.v0.auth.whoami.get({
    headers: { authorization: getAuthHeader() },
  })

  if (req.status !== 200) {
    return null
  }

  return req.data?.user ?? null
}

export async function logout() {
  // No auth header needed: the refresh cookie itself proves the session.
  const req = await api.v0.auth.logout.post()
  return req.status === 200
}

export type TgLoginStartResult = {
  code: string
  expiresIn: number
}

export async function startTgLogin(): Promise<TgLoginStartResult | null> {
  const req = await api.v0.tgLogin.start.post()
  if (req.status !== 200 || !req.data) return null
  return req.data
}

export type TgLoginPollResult = "pending" | "ok" | "gone"

export async function pollTgLogin(code: string): Promise<TgLoginPollResult> {
  const req = await api.v0.tgLogin.poll({ code }).get()
  if (req.status !== 200) return "gone"
  if (req.data?.status === "ok") return "ok"
  return "pending"
}

export async function addCustomLesson({
  customizationData,
}: {
  customizationData: Partial<CustomizationData> & {
    weekday: number
    dayTimeSlot: number
    weekNumber: number
  }
}) {
  const req = await api.v0.customLesson.post({
    body: customizationData,
    extraHeaders: {
      authorization: window.localStorage.getItem("auth-token") || "",
    },
  })

  return req.data
}

export async function editCustomLesson({
  customizationData,
}: {
  customizationData: Partial<CustomizationData> & {
    id: number
    weekday: number
    dayTimeSlot: number
    weekNumber: number
  }
}) {
  const req = await api.v0.customLesson.put({
    body: customizationData,
    extraHeaders: {
      authorization: window.localStorage.getItem("auth-token") || "",
    },
  })

  return req.data
}

export async function deleteCustomLesson({ id }: { id: number }) {
  const req = await api.v0.customLesson({ lessonId: id.toString() }).delete({
    extraHeaders: {
      authorization: window.localStorage.getItem("auth-token") || "",
    },
  })

  return req.data
}
