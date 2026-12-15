import { useId, useState } from "react"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react"
import { Button } from "@/client/components/ui/button"
import { Input } from "@/client/components/ui/input"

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

  function submitSearch() {
    const trimmed = query.trim()
    if (trimmed) onSearch?.(trimmed)
  }

  return (
    <div className="flex flex-row items-center justify-between gap-4 self-stretch px-2 sm:justify-evenly">
      <div className="flex flex-1 flex-row justify-start gap-1">
        {/* Search: icon button on small screens, an expanding input on larger ones */}
        <Button
          className="border-2 sm:hidden"
          onClick={() => onSearch?.(query.trim())}
        >
          <SearchIcon />
        </Button>
        <div className="relative hidden flex-1 items-center sm:flex">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Поиск группы или преподавателя..."
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitSearch()
            }}
            list={suggestionsId}
          />
          <datalist id={suggestionsId}>
            {searchSuggestions.map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
          </datalist>
        </div>
        <Button className="min-w-16 grow" onClick={onPrevWeek}>
          <ArrowLeftIcon />{" "}
          <span className="hidden truncate sm:block">Предыдущая</span>
        </Button>
      </div>

      <a className="px-2">Неделя: {weekNumber}</a>

      <div className="flex flex-1 flex-row justify-end gap-1">
        {/* Settings: icon-only on small screens, expands with a label on larger ones */}
        <Button
          className="border-2 sm:min-w-16 sm:grow"
          onClick={() => onOpenSettings?.()}
        >
          <Settings2Icon />{" "}
          <span className="hidden truncate sm:block">Настройки</span>
        </Button>
        <Button className="min-w-16 grow" onClick={onNextWeek}>
          <span className="hidden truncate sm:block">Следующая</span>
          <ArrowRightIcon />
        </Button>
      </div>
    </div>
  )
}
