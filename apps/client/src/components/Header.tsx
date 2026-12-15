import { Link, useNavigate } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import { Loader2Icon, LogInIcon, LogOutIcon } from "lucide-react"
import { toast } from "sonner"

import { isTMA } from "@tma.js/sdk-react"

import useAuth, { clearAuthCache } from "@/client/hooks/useAuth"
import { logout } from "@/client/api/api"
import { Button } from "@/client/components/ui/button"

export default function Header() {
  const { isLoading, user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  async function handleLogout() {
    const ok = await logout()
    // Drop local auth state and every cached query: schedule and search
    // results belong to the logged-in user.
    clearAuthCache()
    queryClient.clear()
    if (!ok) toast.error("Не удалось выйти из аккаунта")
    navigate({ to: "/login" })
  }

  return (
    <header className="relative flex flex-row gap-2 items-center justify-center bg-slate-900 p-2 text-white shadow-lg sm:justify-start sm:p-4">
      <h1 className="flex items-center gap-2 text-3xl font-semibold text-[#36f3ff] sm:ml-4 sm:text-4xl">
        <Link to="/schedule" className="flex items-center gap-2">
          <img
            src="/ssau-sched-textless.png"
            alt="SSAU-Schedule Logo"
            className="h-8 sm:h-10"
          />
          <span>Schedule</span>
        </Link>
      </h1>
      {isLoading && (
        <Loader2Icon className="ml-2 h-6 w-6 animate-spin text-gray-700" />
      )}
      {user && !isTMA() && (
        <Button
          variant="ghost"
          size="icon"
          title="Выйти"
          aria-label="Выйти"
          className="absolute top-1/2 right-3 -translate-y-1/2 sm:right-4"
          onClick={handleLogout}
        >
          <LogOutIcon />
        </Button>
      )}
      {/* The schedule stays public outside TMA; login is for personal stuff. */}
      {!user && !isLoading && !isTMA() && (
        <Button
          asChild
          variant="ghost"
          title="Войти"
          className="absolute top-1/2 right-3 -translate-y-1/2 px-2 sm:right-4 sm:px-3"
        >
          <Link to="/login" aria-label="Войти">
            <LogInIcon />
            <span className="hidden sm:inline">Войти</span>
          </Link>
        </Button>
      )}
    </header>
  )
}
