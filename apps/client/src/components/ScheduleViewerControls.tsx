import { useEffect, useId, useRef, useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  SearchIcon,
  Settings2Icon,
  UserIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import type {SearchResult} from "@/client/api/api";
import {
  
  searchGroupsAndTeachers
} from "@/client/api/api"
import { Button } from "@/client/components/ui/button"
import { Input } from "@/client/components/ui/input"
import { cn } from "@/client/lib/utils"

export type ScheduleViewTarget = {
  kind: "group" | "teacher"
  id: number
  name: string
}

const SEARCH_DEBOUNCE_MS = 300
const SEARCH_MIN_QUERY_LENGTH = 2
const MIN_WEEK = 1
const MAX_WEEK = 52

/** Small centered numeric input used to jump to an arbitrary week. */
function WeekNumberInput({
  defaultValue,
  onCommit,
  onCancel,
}: {
  defaultValue: number
  onCommit: (week: number) => void
  onCancel: () => void
}) {
  const commit = (value: string) => {
    const week = parseInt(value.trim(), 10)
    if (Number.isNaN(week)) {
      onCancel()
      return
    }
    onCommit(Math.min(Math.max(week, MIN_WEEK), MAX_WEEK))
  }

  return (
    <Input
      type="number"
      inputMode="numeric"
      min={MIN_WEEK}
      max={MAX_WEEK}
      defaultValue={defaultValue}
      className="h-9 w-20 px-2 text-center tabular-nums dark:bg-background"
      autoFocus
      aria-label="Номер недели"
      onKeyDown={(e) => {
        if (e.key === "Enter") commit(e.currentTarget.value)
        else if (e.key === "Escape") onCancel()
      }}
      onBlur={(e) => commit(e.currentTarget.value)}
    />
  )
}

/**
 * Search input with debounced server-side suggestions. Owns its own query
 * state, so typing re-renders only this subtree — not the controls row.
 */
function SearchBox({
  onSelect,
  activeView = null,
  onClearView,
  className,
  autoFocus = false,
}: {
  onSelect: (result: SearchResult) => void
  /** Foreign schedule currently being viewed; replaces the input while set. */
  activeView?: ScheduleViewTarget | null
  onClearView?: () => void
  className?: string
  autoFocus?: boolean
}) {
  const listboxId = useId()
  const [value, setValue] = useState("")
  const [debounced, setDebounced] = useState("")
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timeout = setTimeout(() => setDebounced(value), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
  }, [value])

  const { data: results, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => searchGroupsAndTeachers({ query: debounced }),
    enabled: debounced.trim().length >= SEARCH_MIN_QUERY_LENGTH,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  })

  const shown = results ?? []

  function commit(result: SearchResult) {
    onSelect(result)
    setValue("")
    setOpen(false)
    setActiveIndex(0)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setOpen(true)
      setActiveIndex((i) => Math.min(i + 1, Math.max(shown.length - 1, 0)))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === "Enter") {
      if (open && shown.length > 0) {
        e.preventDefault()
        commit(shown[Math.min(activeIndex, shown.length - 1)])
      } else {
        setOpen(false)
      }
    } else if (e.key === "Escape") {
      setOpen(false)
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn("relative flex items-center", className)}
      onBlur={(e) => {
        if (!containerRef.current?.contains(e.relatedTarget))
          setOpen(false)
      }}
    >
      {activeView ? (
        // Display mode: show which schedule is being viewed instead of the
        // input; the ✕ returns to the user's own schedule.
        <div className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md border-2 border-border bg-background px-3">
          {activeView.kind === "group" ? (
            <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <UserIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate text-left text-sm">
            {activeView.name}
          </span>
          <button
            type="button"
            aria-label="Вернуться к своему расписанию"
            className="-mr-1 shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none"
            onClick={() => onClearView?.()}
          >
            <XIcon className="size-4" />
          </button>
        </div>
      ) : (
        <>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9 dark:bg-background"
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={open}
            aria-controls={listboxId}
            autoComplete="off"
            placeholder="6101-09... / Иванов..."
            value={value}
            onChange={(e) => {
              setValue(e.currentTarget.value)
              setActiveIndex(0)
              setOpen(
                e.currentTarget.value.trim().length >= SEARCH_MIN_QUERY_LENGTH,
              )
            }}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              if (value.trim().length >= SEARCH_MIN_QUERY_LENGTH) setOpen(true)
            }}
          />
        </>
      )}
      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute top-full right-0 left-0 z-50 mt-1 max-h-80 overflow-y-auto rounded-md border-2 border-border bg-background text-left shadow-lg"
        >
          {shown.length > 0 ? (
            shown.map((result, index) => (
              <button
                key={`${result.type}:${result.id}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-sm",
                  index === activeIndex
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent hover:text-accent-foreground",
                )}
                // Prevent the input's blur (which closes the list) before click.
                onMouseDown={(e) => {
                  e.preventDefault()
                  commit(result)
                }}
                onMouseEnter={() => setActiveIndex(index)}
              >
                {result.type === "group" ? (
                  <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <UserIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{result.name}</span>
              </button>
            ))
          ) : (
            <div className="px-3 py-2 text-sm text-muted-foreground">
              {results === undefined || isFetching ? "Поиск..." : "Ничего не найдено"}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Shows which foreign schedule is currently being viewed; the ✕ returns
 * to the user's own schedule.
 *
 * Kept around in case the searchbar display mode ever needs a companion.
 * (Currently the searchbar itself displays the active view instead.)
 *
function ActiveViewChip({
  view,
  onClear,
}: {
  view: ScheduleViewTarget
  onClear: () => void
}) {
  return (
    <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border-2 border-border bg-background px-2 text-sm w-1/3">
      {view.kind === "group" ? (
        <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <UserIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate flex-1 text-left">{view.name}</span>
      <button
        type="button"
        aria-label="Вернуться к своему расписанию"
        className="rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none"
        onClick={onClear}
      >
        <XIcon className="size-4" />
      </button>
    </span>
  )
}
*/

export default function ScheduleViewerControls({
  weekNumber,
  activeView = null,
  onPrevWeek,
  onNextWeek,
  onJumpToWeek,
  onSelect,
  onClearView,
  onOpenSettings,
}: {
  weekNumber: number
  /** Foreign schedule currently being viewed, if any. */
  activeView?: ScheduleViewTarget | null
  onPrevWeek: () => void
  onNextWeek: () => void
  /** Called with a validated week number when the user jumps to a week. */
  onJumpToWeek: (week: number) => void
  /** Called when a search suggestion is committed. */
  onSelect: (result: SearchResult) => void
  /** Called when the user clears the active foreign schedule. */
  onClearView: () => void
  /** Scaffold: settings are not implemented yet. */
  onOpenSettings?: () => void
}) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [weekEditing, setWeekEditing] = useState(false)

  // Committing a selection keeps the mobile searchbar open: it doubles as
  // the display for what the user is currently viewing.
  function handleSelect(result: SearchResult) {
    setSearchOpen(true)
    onSelect(result)
  }

  return (
    <>
      {/* Mobile searchbar, toggled by the search button in the controls row */}
      {searchOpen && (
        <div className="flex flex-row items-center gap-1 self-stretch px-2 pb-1 sm:hidden">
          <SearchBox
            onSelect={handleSelect}
            activeView={activeView}
            onClearView={onClearView}
            className="min-w-0 flex-1"
            autoFocus
          />
        </div>
      )}

      <div className="flex flex-row items-center justify-between gap-2 self-stretch px-2 sm:justify-evenly">
        <div className="flex flex-1 flex-row justify-start gap-1">
          <Button className="min-w-16 flex-1" onClick={onPrevWeek}>
            <ArrowLeftIcon />{" "}
            <span className="hidden truncate sm:block">Предыдущая</span>
          </Button>
          <Button
            className="border-2 sm:hidden"
            aria-expanded={searchOpen}
            aria-label={searchOpen ? "Закрыть поиск" : "Поиск"}
            onClick={() => setSearchOpen((open) => !open)}
          >
            {searchOpen ? <XIcon /> : <SearchIcon />}
          </Button>
          <div className="hidden min-w-0 flex-2 items-center sm:flex">
            <SearchBox
              onSelect={handleSelect}
              activeView={activeView}
              onClearView={onClearView}
              className="flex-1"
            />
          </div>
        </div>

        {weekEditing ? (
          <WeekNumberInput
            defaultValue={weekNumber}
            onCommit={(week) => {
              setWeekEditing(false)
              onJumpToWeek(week)
            }}
            onCancel={() => setWeekEditing(false)}
          />
        ) : (
          <button
            type="button"
            className="cursor-pointer rounded-md border-x-2 border-border px-2 tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground"
            title="Перейти к неделе"
            onClick={() => setWeekEditing(true)}
          >
            Неделя: {weekNumber}
          </button>
        )}

        <div className="flex flex-1 flex-row justify-end gap-1">
          {/* Settings: icon-only on small screens, expands with a label on larger ones */}
          <Button
            className="border-2 sm:min-w-16 sm:flex-2"
            onClick={() => onOpenSettings?.()}
          >
            <Settings2Icon />{" "}
            <span className="hidden truncate sm:block">Настройки</span>
          </Button>
          <Button className="min-w-16 flex-1" onClick={onNextWeek}>
            <span className="hidden truncate sm:block">Следующая</span>
            <ArrowRightIcon />
          </Button>
        </div>
      </div>
    </>
  )
}
