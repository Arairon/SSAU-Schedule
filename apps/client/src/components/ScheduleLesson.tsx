import {
  BellIcon,
  BellOffIcon,
  ExternalLinkIcon,
  PenIcon,
  PlusIcon,
  TrashIcon,
  UsersIcon,
} from "lucide-react"
import { useState } from "react"
import { getWeekFromDate } from "@ssau-schedule/shared/date"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { TimetableLesson } from "@ssau-schedule/shared/timetable"
import type { CustomizationData, LessonDateTime } from "@/client/lib/types"
import { stylemap } from "@/client/components/ScheduleViewer"
import { Button } from "@/client/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu"
import { useIsMobile } from "@/client/hooks/useIsMobile"
import useEditorState from "@/client/hooks/useEditorState"
import { addCustomLesson, editCustomLesson } from "@/client/api/api"
import { getLessonCustomization } from "@/client/lib/utils"

export function ScheduleLessonWindow({
  hasMenu = true,
  time = null,
}: {
  hasMenu?: boolean
  time?: LessonDateTime | null
}) {
  const { openEditDialog } = useEditorState()
  const s = stylemap.lessonTypes.Window

  const isMobile = useIsMobile()

  if (!hasMenu || !time)
    return (
      <div className="flex flex-col gap-1">
        <div className={"flex-1 " + s.cardStyle}>
          <div className={"rounded-xl p-1 " + s.barStyle}></div>
          <div className="px-1 text-left">
            <p className={s.nameStyle}>{s.name}</p>
          </div>
        </div>
      </div>
    )

  return (
    <div className="flex flex-col gap-1">
      <div
        className={
          "flex flex-col items-center justify-center flex-1 group p-2 " +
          s.cardStyle
        }
      >
        <Button
          variant={"ghost"}
          className={
            "border-dashed transition-opacity  " +
            (isMobile ? "opacity-20" : "opacity-0 group-hover:opacity-20")
          }
          onClick={() => {
            openEditDialog({ lesson: null, time })
          }}
        >
          <PlusIcon /> Добавить пару
        </Button>
      </div>
    </div>
  )
}

export function ScheduleLesson({
  lesson,
  hasMenu = true,
  requestedGroup = null,
}: {
  lesson: TimetableLesson | null
  hasMenu?: boolean
  requestedGroup?: string | null
}) {
  if (!lesson) return <ScheduleLessonWindow hasMenu={false} />
  return (
    <div className="flex flex-col gap-1">
      {[lesson, ...lesson.alts].map((l) =>
        hasMenu ? (
          <ScheduleSingleLessonInteractive
            key={l.id}
            lesson={l}
            requestedGroup={requestedGroup}
          />
        ) : (
          <ScheduleSingleLesson
            key={l.id}
            lesson={l}
            requestedGroup={requestedGroup}
          />
        ),
      )}
    </div>
  )
}

type CustomizedState = "added" | "removed" | "modified" | null

function groupGrouplist(groups: string[]) {
  const result: Record<string, string[]> = {}
  for (const group of [...groups].sort()) {
    const [number, spec] = group.split("-")
    if (!result[spec]) result[spec] = []
    result[spec].push(number)
  }
  return result
}

function GroupList({
  groups,
  style,
}: {
  groups: string[]
  style: string
}) {
  return (
    <div className={style + " flex flex-col gap-1"}>
      {Object.entries(groupGrouplist(groups)).map(([spec, numbers]) => (
        <div key={spec} className="flex flex-row items-center gap-1">
          <div
            className="grid grid-flow-row gap-x-1"
            style={{
              gridTemplateColumns: `repeat(${Math.min(numbers.length, 4)}, auto)`,
            }}
          >
            {numbers.map((number) => (
              <a key={number}>{number}</a>
            ))}
          </div>
          <a> - </a>
          <div>{spec}</div>
        </div>
      ))}
    </div>
  )
}

function getCustomizedState(
  lesson: TimetableLesson,
): CustomizedState {
  if (!lesson.customized) return null
  if (lesson.original?.id) {
    return lesson.customized.hidden ? "removed" : "modified"
  }
  return "added"
}

function customizationIndicator(type: Exclude<CustomizedState, null>) {
  switch (type) {
    case "added":
      return <span>+</span>
    case "removed":
      return <span>-</span>
    case "modified":
      return <span>*</span>
  }
}

/**
 * The static visual for a single lesson (regular, added, hidden or modified).
 * Used by both the read-only view and as the context-menu trigger.
 */
function LessonCard({
  lesson,
  customized,
  className = "flex-1",
  requestedGroup = null,
}: {
  lesson: TimetableLesson
  customized: CustomizedState
  className?: string
  /** Group whose schedule is being viewed; others are revealed on demand. */
  requestedGroup?: string | null
}) {
  const s = stylemap.lessonTypes[lesson.type]
  const [groupsOpen, setGroupsOpen] = useState(requestedGroup === null)

  // Show the toggle only when the lesson involves groups other than the
  // requested one. Without a known requested group (own schedule, teacher
  // view), any multi-group lesson counts.
  const otherGroups = requestedGroup
    ? lesson.groups.filter((g) => g !== requestedGroup)
    : lesson.groups

  return (
    <div
      className={
        className +
        " " +
        s.cardStyle +
        (customized === "removed" ? " grayscale-50 opacity-50" : "")
      }
    >
      <div className={"rounded-xl p-1 " + s.barStyle}></div>
      <div className="px-1 text-left">
        <p className="flex flex-row">
          <a className={"flex-1 " + s.nameStyle}>{lesson.discipline}</a>
          {customized && customizationIndicator(customized)}
        </p>
        <hr className="my-1 border-white" />
        <p className={"text-sm " + s.teacherStyle}>{lesson.teacher.name}</p>
        <p className="flex w-full flex-row items-center">
          <a
            className={
              "flex flex-1 grow flex-row items-center gap-1 whitespace-nowrap " +
              s.placeStyle
            }
            href={lesson.conferenceUrl ?? undefined}
            target="_blank"
            rel="noopener noreferrer"
            title="Перейти к конференции"
            onClick={(e) => e.stopPropagation()}
          >
            {lesson.isOnline
              ? "Online"
              : `${lesson.building} - ${lesson.room}`}
            {lesson.conferenceUrl && <ExternalLinkIcon size={16} />}
          </a>
          {lesson.subgroup && (
            <a className={s.subgroupStyle}>Подгруппа: {lesson.subgroup}</a>
          )}
          {lesson.isIet && <a className={s.ietStyle}>ИОТ</a>}
          {otherGroups.length > 0 && (
            <button
              type="button"
              className="shrink-0 rounded-sm p-1 transition-colors hover:bg-white/20"
              title="Другие группы на этой паре"
              aria-expanded={groupsOpen}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                setGroupsOpen((open) => !open)
              }}
            >
              <UsersIcon size={16} />
            </button>
          )}
        </p>
        {groupsOpen && otherGroups.length > 0 && (
          <GroupList groups={otherGroups} style={s.groupListStyle} />
        )}
      </div>
    </div>
  )
}

export function ScheduleSingleLesson({
  lesson,
  requestedGroup = null,
}: {
  lesson: TimetableLesson | null
  requestedGroup?: string | null
}) {
  if (!lesson) return <ScheduleLessonWindow hasMenu={false} />
  return (
    <LessonCard
      lesson={lesson}
      customized={getCustomizedState(lesson)}
      requestedGroup={requestedGroup}
    />
  )
}

type CustomizationDataPayload = Partial<CustomizationData> & {
  weekNumber: number
  weekday: number
  dayTimeSlot: number
}

export function ScheduleSingleLessonInteractive({
  lesson,
  hasMenu = true,
  requestedGroup = null,
}: {
  lesson: TimetableLesson | null
  hasMenu?: boolean
  requestedGroup?: string | null
}) {
  const { openEditDialog, openDeleteDialog } = useEditorState()
  const queryClient = useQueryClient()
  const toggleHidden = useMutation({
    mutationKey: [
      "customLesson",
      "ignore",
      lesson?.id,
      lesson?.customized?.hidden,
    ],
    mutationFn: () => {
      if (!lesson) throw new Error("Attempt to modify a null lesson")

      const customizationData = getLessonCustomization(lesson)
      customizationData.hideLesson = !customizationData.hideLesson
      if (lesson.original || !lesson.customized)
        customizationData.lessonId = lesson.original?.id || lesson.id

      let promise: Promise<any>
      if (lesson.customized) {
        promise = editCustomLesson({
          customizationData: customizationData as CustomizationDataPayload & {
            id: number
          },
        })
      } else {
        promise = addCustomLesson({
          customizationData: customizationData as CustomizationDataPayload,
        })
      }
      toast.promise(promise, {
        loading: "Обновляем...",
        error: "Произошла ошибка",
        success: "Пара обновлена",
      })
      return promise
    },
    onSuccess: (data: unknown) => {
      if (Array.isArray(data)) {
        const numbers = data.map((i) => i?.weekNumber || 0)
        return queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === "schedule" && numbers.includes(q.queryKey[1]),
        })
      }
      const week = (data as any)?.weekNumber || 0
      if (week) {
        queryClient.invalidateQueries({ queryKey: ["schedule", week] })
        if (lesson)
          queryClient.invalidateQueries({
            queryKey: ["schedule", getWeekFromDate(lesson.beginTime)],
          })
      } else queryClient.invalidateQueries({ queryKey: ["schedule"] })
    },
  })

  if (!lesson) return <ScheduleLessonWindow hasMenu={false} />

  const customized = getCustomizedState(lesson)

  if (!hasMenu)
    return (
      <LessonCard
        lesson={lesson}
        customized={customized}
        requestedGroup={requestedGroup}
      />
    )

  function toggleLessonHidden() {
    toggleHidden.mutate()
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <LessonCard
          lesson={lesson}
          customized={customized}
          className="flex-1 cursor-pointer"
          requestedGroup={requestedGroup}
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent>
        <DropdownMenuItem onClick={toggleLessonHidden}>
          {lesson.customized?.hidden ? (
            <>
              <BellOffIcon /> Восстановить
            </>
          ) : (
            <>
              <BellIcon /> Игнорировать
            </>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            openEditDialog({
              lesson,
              time: {
                weekNumber: getWeekFromDate(lesson.beginTime),
                weekday: lesson.beginTime.getDay(),
                dayTimeSlot: lesson.dayTimeSlot,
              },
            })
          }
        >
          <PenIcon /> Редактировать
        </DropdownMenuItem>
        {customized && (
          <DropdownMenuItem
            className="focus:bg-destructive/50 focus:text-destructive-foreground"
            onClick={() => openDeleteDialog({ lesson })}
          >
            <div className="flex flex-row items-center gap-2">
              <TrashIcon /> {lesson.original?.id ? "Сбросить" : "Удалить"}
            </div>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
