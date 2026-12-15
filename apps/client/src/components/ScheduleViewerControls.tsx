import { useId, useState } from "react"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  SearchIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react"
import { Button } from "@/client/components/ui/button"
import { Input } from "@/client/components/ui/input"

function SearchInput({
  listId,
  value,
  onChange,
  onSubmit,
  className,
  autoFocus = false,
}: {
  listId: string
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  className?: string
  autoFocus?: boolean
}) {
  return (
    <Input
      className={className}
      autoFocus={autoFocus}
      placeholder="6101-09... / Иванов..."
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onSubmit()
      }}
      list={listId}
    />
  )
}

export default function ScheduleViewerControls({
  weekNumber,
  onPrevWeek,
  onNextWeek,
  onSearch,
  onOpenSettings,
  searchSuggestions = [],
}: {
  weekNumber: number
  onPrevWeek: () => void
  onNextWeek: () => void
  /** Called on Enter (or the small-screen search button) with the trimmed query. Scaffold: group/teacher search is not wired up yet. */
  onSearch?: (query: string) => void
  /** Scaffold: settings are not implemented yet. */
  onOpenSettings?: () => void
  /** Autofill suggestions for the search input (groups/teachers). Scaffold: pass fetched suggestions here later. */
  searchSuggestions?: Array<string>
}) {
  const suggestionsId = useId()
  const [query, setQuery] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)

  function submitSearch() {
    const trimmed = query.trim()
    if (trimmed) onSearch?.(trimmed)
  }

  return (
    <>
      {/* Mobile searchbar, toggled by the search button in the controls row */}
      {searchOpen && (
        <div className="flex flex-row items-center gap-1 px-2 pb-1 sm:hidden">
          <div className="relative flex flex-1 items-center">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <SearchInput
              className="pl-9"
              listId={suggestionsId}
              value={query}
              onChange={setQuery}
              onSubmit={submitSearch}
              autoFocus
            />
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Закрыть поиск"
            onClick={() => setSearchOpen(false)}
          >
            <XIcon />
          </Button>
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
            onClick={() => setSearchOpen((open) => !open)}
          >
            <SearchIcon />
          </Button>
          <div className="relative hidden flex-1 items-center sm:flex">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <SearchInput
              className="pl-9"
              listId={suggestionsId}
              value={query}
              onChange={setQuery}
              onSubmit={submitSearch}
            />
          </div>
          <datalist id={suggestionsId}>
            {searchSuggestions.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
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
