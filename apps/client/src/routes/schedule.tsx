import { createFileRoute, redirect } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getWeekFromDate } from "@ssau-schedule/shared/date"
import { useEffect, useState } from "react"
import z from "zod"
import { LoaderCircleIcon, TriangleAlertIcon } from "lucide-react"
import { toast } from "sonner"
import type { SearchResult } from "@/client/api/api"
import type {ScheduleViewTarget} from "@/client/components/ScheduleViewerControls";
import { getSchedule } from "@/client/api/api"
import ScheduleViewer from "@/client/components/ScheduleViewer"
import ScheduleViewerControls from "@/client/components/ScheduleViewerControls"
import ScheduleViewerWithEditor from "@/client/components/ScheduleViewerWithEditor"
import useAuth, { useAuthState } from "@/client/hooks/useAuth"

// Custom lesson editing is disabled for the `webapp-messing-around` branch.
// Set to `true` to restore ScheduleViewerWithEditor (edit/add/delete lessons).
const CUSTOM_LESSON_EDITING_ENABLED = false

export const Route = createFileRoute("/schedule")({
  component: App,
  validateSearch: z.object({
    groupId: z.coerce.number().optional(),
    groupName: z.string().optional(), // Display-only; ids drive fetching
    teacherId: z.coerce.number().optional(),
    teacherName: z.string().optional(),
  }),
  beforeLoad: (_ctx) => {
    const auth = useAuthState.getState()
    if (!auth.user) {
      throw redirect({ to: "/login" })
    }
    if (!auth.user.groupId) {
      throw redirect({ to: "/lk/login" })
    }
  },
})

// TODO: Better invalidateQueries

// const testSchedule = ScheduleSchema.parse(JSON.parse('{"days":[{"week":16,"endTime":"2025-12-15T11:05:00.000Z","lessons":[{"id":4863493,"alts":[{"id":4891353,"alts":[],"room":"511","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T05:35:00.000Z","teacher":"Лёзина Ирина Викторовна","building":"14","isOnline":false,"subgroup":2,"beginTime":"2025-12-15T04:00:00.000Z","discipline":"Обьектно-ориентированное программирование","dayTimeSlot":1,"conferenceUrl":null}],"room":"423","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T05:35:00.000Z","teacher":"Кудрина Мария Александровна","building":"14","isOnline":false,"subgroup":1,"beginTime":"2025-12-15T04:00:00.000Z","discipline":"Компьютерная графика","dayTimeSlot":1,"conferenceUrl":"https://bbb.ssau.ru/b/ua4-dth-w3c"},{"id":4891365,"alts":[{"id":4863501,"alts":[],"room":"423","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T07:20:00.000Z","teacher":"Кудрина Мария Александровна","building":"14","isOnline":false,"subgroup":1,"beginTime":"2025-12-15T05:45:00.000Z","discipline":"Компьютерная графика","dayTimeSlot":2,"conferenceUrl":"https://bbb.ssau.ru/b/ua4-dth-w3c"}],"room":"511","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T07:20:00.000Z","teacher":"Лёзина Ирина Викторовна","building":"14","isOnline":false,"subgroup":2,"beginTime":"2025-12-15T05:45:00.000Z","discipline":"Обьектно-ориентированное программирование","dayTimeSlot":2,"conferenceUrl":null},{"id":4888335,"alts":[],"room":"430","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T09:05:00.000Z","teacher":"Якуткина Галина Николаевна","building":"14","isOnline":false,"subgroup":null,"beginTime":"2025-12-15T07:30:00.000Z","discipline":"Теория вероятностей и случайных процессов","dayTimeSlot":3,"conferenceUrl":null},{"id":4937019,"alts":[],"room":"425","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-15T11:05:00.000Z","teacher":"Максимов Валерий Владимирович","building":"14","isOnline":false,"subgroup":null,"beginTime":"2025-12-15T09:30:00.000Z","discipline":"Физика","dayTimeSlot":4,"conferenceUrl":null}],"weekday":1,"beginTime":"2025-12-15T04:00:00.000Z","lessonCount":4},{"week":16,"endTime":"2025-12-16T11:05:00.000Z","lessons":[{"id":4960557,"alts":[],"room":"513","type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D"],"endTime":"2025-12-16T05:35:00.000Z","teacher":"Теряева Ольга Викторовна","building":"адм","isOnline":false,"subgroup":null,"beginTime":"2025-12-16T04:00:00.000Z","discipline":"Электротехника","dayTimeSlot":1,"conferenceUrl":"https://bbb.ssau.ru/b/dtv-paa-cre"},{"id":4984543,"alts":[{"id":4960564,"alts":[],"room":"407","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T07:20:00.000Z","teacher":"Ивкина Маргарита Викторовна","building":"15","isOnline":false,"subgroup":1,"beginTime":"2025-12-16T05:45:00.000Z","discipline":"Иностранный  язык","dayTimeSlot":2,"conferenceUrl":"https://bbb.ssau.ru/b/eh7-zp2-a3e"}],"room":"409","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T07:20:00.000Z","teacher":"Царёва Александра Владимировна","building":"15","isOnline":false,"subgroup":2,"beginTime":"2025-12-16T05:45:00.000Z","discipline":"Иностранный  язык","dayTimeSlot":2,"conferenceUrl":"https://bbb.ssau.ru/b/vhm-au6-w3j"},{"id":4932027,"alts":[{"id":4921669,"alts":[],"room":"407","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T09:05:00.000Z","teacher":"Варфоломеева Вера Васильевна","building":"14","isOnline":false,"subgroup":2,"beginTime":"2025-12-16T07:30:00.000Z","discipline":"Основы безопасности жизнедеятельности","dayTimeSlot":3,"conferenceUrl":null}],"room":"101","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T09:05:00.000Z","teacher":"Капитуров Андрей Евгеньевич","building":"адм","isOnline":false,"subgroup":1,"beginTime":"2025-12-16T07:30:00.000Z","discipline":"Электротехника","dayTimeSlot":3,"conferenceUrl":null},{"id":4932042,"alts":[{"id":4921673,"alts":[],"room":"407","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T11:05:00.000Z","teacher":"Варфоломеева Вера Васильевна","building":"14","isOnline":false,"subgroup":2,"beginTime":"2025-12-16T09:30:00.000Z","discipline":"Основы безопасности жизнедеятельности","dayTimeSlot":4,"conferenceUrl":null}],"room":"101","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-16T11:05:00.000Z","teacher":"Капитуров Андрей Евгеньевич","building":"адм","isOnline":false,"subgroup":1,"beginTime":"2025-12-16T09:30:00.000Z","discipline":"Электротехника","dayTimeSlot":4,"conferenceUrl":null}],"weekday":2,"beginTime":"2025-12-16T04:00:00.000Z","lessonCount":4},{"week":16,"endTime":"2025-12-17T11:05:00.000Z","lessons":[{"id":4906273,"alts":[],"room":"502","type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D"],"endTime":"2025-12-17T05:35:00.000Z","teacher":"Варфоломеева Вера Васильевна","building":"14","isOnline":false,"subgroup":null,"beginTime":"2025-12-17T04:00:00.000Z","discipline":"Основы безопасности жизнедеятельности","dayTimeSlot":1,"conferenceUrl":null},{"id":4906266,"alts":[],"room":"502","type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D"],"endTime":"2025-12-17T07:20:00.000Z","teacher":"Максимов Валерий Владимирович","building":"14","isOnline":false,"subgroup":null,"beginTime":"2025-12-17T05:45:00.000Z","discipline":"Физика","dayTimeSlot":2,"conferenceUrl":null},{"id":5060196,"alts":[],"room":"409","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-17T09:05:00.000Z","teacher":"Капитуров Андрей Евгеньевич","building":"адм","isOnline":false,"subgroup":2,"beginTime":"2025-12-17T07:30:00.000Z","discipline":"Электротехника","dayTimeSlot":3,"conferenceUrl":null},{"id":5060197,"alts":[],"room":"409","type":"Lab","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-17T11:05:00.000Z","teacher":"Капитуров Андрей Евгеньевич","building":"адм","isOnline":false,"subgroup":2,"beginTime":"2025-12-17T09:30:00.000Z","discipline":"Электротехника","dayTimeSlot":4,"conferenceUrl":null}],"weekday":3,"beginTime":"2025-12-17T04:00:00.000Z","lessonCount":4},{"week":16,"endTime":"2025-12-18T14:35:00.000Z","lessons":[{"id":4777167,"alts":[],"room":"Спорткомплекс","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D","6204-090301D","6205-090301D","6206-090301D","6201-010302D","6202-010302D","6203-010302D","6204-010302D","6205-010302D"],"endTime":"2025-12-18T07:20:00.000Z","teacher":"Преподаватели Каф Физвоспитания","building":"6","isOnline":false,"subgroup":null,"beginTime":"2025-12-18T05:45:00.000Z","discipline":"Элективные курсы по физической культуре и спорту","dayTimeSlot":2,"conferenceUrl":null},{"id":4855946,"alts":[],"room":null,"type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D","6204-090301D","6205-090301D","6206-090301D"],"endTime":"2025-12-18T11:05:00.000Z","teacher":"Кудрина Мария Александровна","building":null,"isOnline":true,"subgroup":null,"beginTime":"2025-12-18T09:30:00.000Z","discipline":"Компьютерная графика","dayTimeSlot":4,"conferenceUrl":"https://bbb.ssau.ru/b/ua4-dth-w3c"},{"id":4855910,"alts":[],"room":null,"type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D","6204-090301D","6205-090301D","6206-090301D"],"endTime":"2025-12-18T12:50:00.000Z","teacher":"Лёзина Ирина Викторовна","building":null,"isOnline":true,"subgroup":null,"beginTime":"2025-12-18T11:15:00.000Z","discipline":"Обьектно-ориентированное программирование","dayTimeSlot":5,"conferenceUrl":"https://bbb.ssau.ru/b/2dx-mxx-pjn-b2n"},{"id":4888302,"alts":[],"room":null,"type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D","6204-090301D","6205-090301D","6206-090301D"],"endTime":"2025-12-18T14:35:00.000Z","teacher":"Якуткина Галина Николаевна","building":null,"isOnline":true,"subgroup":null,"beginTime":"2025-12-18T13:00:00.000Z","discipline":"Теория вероятностей и случайных процессов","dayTimeSlot":6,"conferenceUrl":"https://us05web.zoom.us/j/6418291288?pwd=a1pELzV4YTZDK3BFekN0aFVsbFh3QT09"}],"weekday":4,"beginTime":"2025-12-18T05:45:00.000Z","lessonCount":4},{"week":16,"endTime":"2025-12-19T09:05:00.000Z","lessons":[{"id":4858625,"alts":[],"room":"419","type":"Lection","flows":[],"isIet":false,"groups":["6201-090301D","6202-090301D","6203-090301D"],"endTime":"2025-12-19T05:35:00.000Z","teacher":"Горелов Георгий Николаевич","building":"3","isOnline":false,"subgroup":null,"beginTime":"2025-12-19T04:00:00.000Z","discipline":"Математический анализ","dayTimeSlot":1,"conferenceUrl":"https://bbb.ssau.ru/b/4qz-ron-7ha-ssv"},{"id":4932186,"alts":[],"room":"101а","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-19T07:20:00.000Z","teacher":"Теряева Ольга Викторовна","building":"адм","isOnline":false,"subgroup":null,"beginTime":"2025-12-19T05:45:00.000Z","discipline":"Электротехника","dayTimeSlot":2,"conferenceUrl":null},{"id":4959361,"alts":[],"room":"417","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-19T09:05:00.000Z","teacher":"Первова Татьяна Геннадьевна","building":"7","isOnline":false,"subgroup":null,"beginTime":"2025-12-19T07:30:00.000Z","discipline":"Математический анализ","dayTimeSlot":3,"conferenceUrl":null}],"weekday":5,"beginTime":"2025-12-19T04:00:00.000Z","lessonCount":3},{"week":16,"endTime":"2025-12-20T12:50:00.000Z","lessons":[{"id":5004058,"alts":[],"room":"425","type":"Practice","flows":[],"isIet":false,"groups":["6201-090301D"],"endTime":"2025-12-20T12:50:00.000Z","teacher":"Кухорев Виталий Сергеевич","building":"14","isOnline":false,"subgroup":null,"beginTime":"2025-12-20T11:15:00.000Z","discipline":"История  России","dayTimeSlot":5,"conferenceUrl":"https://bbb.ssau.ru/b/201-fmu-osf-kh2"}],"weekday":6,"beginTime":"2025-12-20T11:15:00.000Z","lessonCount":1}],"week":16,"year":14,"weekId":16,"groupId":531023227}'))
function App() {
  const { isLoading, user, error: authError } = useAuth()

  if (isLoading) {
    return (
      <main className="flex flex-1 flex-col items-center justify-stretch bg-slate-800 py-2 text-center text-xl text-white sm:px-2 sm:text-2xl">
        <div className="flex min-h-[50vh] flex-col items-center justify-center">
          <LoaderCircleIcon size={64} className="animate-spin text-slate-400" />
        </div>
      </main>
    )
  }

  if (!user) {
    return (
      <main className="flex flex-1 flex-col items-center justify-stretch bg-slate-800 py-2 text-center text-xl text-white sm:px-2 sm:text-2xl">
        <div className="flex flex-col items-center gap-2 py-16">
          <TriangleAlertIcon size={64} className="text-red-400" />
          <a>Ошибка авторизации</a>
          <p className="text-sm">{authError}</p>
        </div>
      </main>
    )
  }
  return <Schedule />
}

function Schedule() {
  const { user } = useAuth()
  const today = new Date()
  const [weekNumber, setWeekNumber] = useState(getWeekFromDate(today))

  const search = Route.useSearch()
  const navigate = Route.useNavigate()

  const queryClient = useQueryClient()

  const activeView: ScheduleViewTarget | null = search.teacherId
    ? {
        kind: "teacher",
        id: search.teacherId,
        name: search.teacherName ?? `Преподаватель #${search.teacherId}`,
      }
    : search.groupId
      ? {
          kind: "group",
          id: search.groupId,
          name: search.groupName ?? `Группа #${search.groupId}`,
        }
      : null

  const { isLoading, data, error } = useQuery({
    queryKey: [
      "schedule",
      weekNumber,
      activeView?.kind ?? "own",
      activeView?.id ?? null,
    ],
    queryFn: () =>
      getSchedule({
        week: weekNumber,
        groupId: search.groupId,
        teacherId: search.teacherId,
      }),
    staleTime: 300_000,
    retry: false,
  })

  useEffect(() => {
    if (error) return
    // Prefetch the neighbouring weeks so switching feels instant.
    if (weekNumber < 52)
      queryClient.prefetchQuery({
        queryKey: [
          "schedule",
          weekNumber + 1,
          activeView?.kind ?? "own",
          activeView?.id ?? null,
        ],
        queryFn: () =>
          getSchedule({
            week: weekNumber + 1,
            groupId: search.groupId,
            teacherId: search.teacherId,
          }),
        staleTime: 300_000,
        retry: false,
      })
    if (weekNumber > 1)
      queryClient.prefetchQuery({
        queryKey: [
          "schedule",
          weekNumber - 1,
          activeView?.kind ?? "own",
          activeView?.id ?? null,
        ],
        queryFn: () =>
          getSchedule({
            week: weekNumber - 1,
            groupId: search.groupId,
            teacherId: search.teacherId,
          }),
        staleTime: 300_000,
        retry: false,
      })
  }, [weekNumber, error, queryClient, activeView?.kind, activeView?.id, search.groupId, search.teacherId])

  function handleSelect(result: SearchResult) {
    navigate({
      search: (prev) =>
        result.type === "group"
          ? {
              ...prev,
              groupId: result.id,
              groupName: result.name,
              teacherId: undefined,
              teacherName: undefined,
            }
          : {
              ...prev,
              teacherId: result.id,
              teacherName: result.name,
              groupId: undefined,
              groupName: undefined,
            },
    })
  }

  function handleClearView() {
    navigate({
      search: (prev) => ({
        ...prev,
        groupId: undefined,
        groupName: undefined,
        teacherId: undefined,
        teacherName: undefined,
      }),
    })
  }

  function getViewer() {
    if (isLoading) {
      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center">
          <LoaderCircleIcon size={64} className="animate-spin text-slate-400" />
        </div>
      )
    }

    if (!data) {
      return (
        <div className="flex flex-col items-center gap-2 py-16">
          <TriangleAlertIcon size={64} className="text-red-400" />
          <a>Произошла ошибка</a>
          {error && (
            <a className="text-sm">
              {error.name}: {error.message}
            </a>
          )}
        </div>
      )
    }

    let requestedGroup: string|null = null
    if (activeView?.kind === "group")
      requestedGroup = search.groupName ?? null
    else if (activeView?.kind !== "teacher")
      requestedGroup = user?.group?.name ?? null
    
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- intentional feature flag, disabled on this branch
    if (CUSTOM_LESSON_EDITING_ENABLED) {
      return (
        <ScheduleViewerWithEditor
          schedule={data}
          requestedGroup={requestedGroup}
        />
      )
    }
    return <ScheduleViewer schedule={data} requestedGroup={requestedGroup} />
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-stretch bg-slate-800 py-2 text-center text-xl text-white sm:px-2 sm:text-2xl">
      <ScheduleViewerControls
        weekNumber={weekNumber}
        activeView={activeView}
        onPrevWeek={() => setWeekNumber(weekNumber - 1)}
        onNextWeek={() => setWeekNumber(weekNumber + 1)}
        onJumpToWeek={setWeekNumber}
        onSelect={handleSelect}
        onClearView={handleClearView}
        onOpenSettings={() => toast("Not implemented yet")}
      />
      {getViewer()}
    </main>
  )
}
