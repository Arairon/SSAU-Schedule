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

/**
 * Search input with debounced server-side suggestions. Owns its own query
 * state, so typing re-renders only this subtree — not the controls row.
 */
function SearchBox({
  onSelect,
  className,
  autoFocus = false,
}: {
  onSelect: (result: SearchResult) => void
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
          setOpen(e.currentTarget.value.trim().length >= SEARCH_MIN_QUERY_LENGTH)
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          if (value.trim().length >= SEARCH_MIN_QUERY_LENGTH) setOpen(true)
        }}
      />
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
 */
function ActiveViewChip({
  view,
  onClear,
}: {
  view: ScheduleViewTarget
  onClear: () => void
}) {
  return (
    <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border-2 border-border bg-background px-2 text-sm">
      {view.kind === "group" ? (
        <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <UserIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="max-w-32 truncate sm:max-w-48">{view.name}</span>
      <button
        type="button"
        aria-label="Вернуться к своему расписанию"
        className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none"
        onClick={onClear}
      >
        <XIcon className="size-3.5" />
      </button>
    </span>
  )
}

export default function ScheduleViewerControls({
  weekNumber,
  activeView = null,
  onPrevWeek,
  onNextWeek,
  onSelect,
  onClearView,
  onOpenSettings,
}: {
  weekNumber: number
  /** Foreign schedule currently being viewed, if any. */
  activeView?: ScheduleViewTarget | null
  onPrevWeek: () => void
  onNextWeek: () => void
  /** Called when a search suggestion is committed. */
  onSelect: (result: SearchResult) => void
  /** Called when the user clears the active foreign schedule. */
  onClearView: () => void
  /** Scaffold: settings are not implemented yet. */
  onOpenSettings?: () => void
}) {
  const [searchOpen, setSearchOpen] = useState(false)

  return (
    <>
      {/* Mobile searchbar, toggled by the search button in the controls row */}
      {searchOpen && (
        <div className="flex flex-row items-center gap-1 self-stretch px-2 pb-1 sm:hidden">
          <div className="flex w-full flex-1 items-center gap-1">
            {activeView && (
              <ActiveViewChip view={activeView} onClear={onClearView} />
            )}
            <SearchBox onSelect={onSelect} className="min-w-0 flex-1" autoFocus />
          </div>
        </div>
      )}

      <div className="flex flex-row items-center justify-between gap-4 self-stretch px-2 sm:justify-evenly">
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
          <div className="hidden flex-1 items-center gap-1 sm:flex">
            {activeView && (
              <ActiveViewChip view={activeView} onClear={onClearView} />
            )}
            <SearchBox onSelect={onSelect} className="min-w-0 flex-1" />
          </div>
        </div>

        <a className="px-2">Неделя: {weekNumber}</a>

        <div className="flex flex-1 flex-row justify-end gap-1">
          {/* Settings: icon-only on small screens, expands with a label on larger ones */}
          <Button
            className="border-2 sm:min-w-16 sm:flex-1"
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
