import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import {
  AlertCircleIcon,
  CheckIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from "lucide-react"
import z from "zod"
import { isTMA } from "@tma.js/sdk-react"
import { toast } from "sonner"
import useAuth, { useAuthState } from "@/client/hooks/useAuth"
import { pollTgLogin, startTgLogin } from "@/client/api/api"
import { env } from "@/client/env"
import { Input } from "@/client/components/ui/input"
import { Button } from "@/client/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/client/components/ui/collapsible"

export const Route = createFileRoute("/login")({
  validateSearch: z.object({
    // Login code minted by the bot via /app ("bot -> webapp" flow)
    code: z.string().optional(),
  }),
  component: RouteComponent,
  beforeLoad: (_ctx) => {
    const auth = useAuthState.getState()
    if (auth.user?.groupId) {
      throw redirect({ to: "/schedule" })
    }
    if (auth.user && !auth.user.groupId) {
      throw redirect({ to: "/lk/login" })
    }
    if (isTMA()) {
      throw redirect({ to: "/tg-wait" })
    }
  },
})

type TgLoginStatus = "waiting" | "expired" | "error"
type CodeOrigin = "bot" | "web"

const POLL_INTERVAL_MS = 2500

function TelegramIcon(props: React.ComponentProps<"svg">) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  )
}

function RouteComponent() {
  const navigate = useNavigate()
  const { user, refetch } = useAuth()
  const searchCode = Route.useSearch().code

  // Code minted by the bot via /app — captured once, cleared on retry
  const [botCode, setBotCode] = useState<string | null>(searchCode ?? null)
  // Bumped to mint a fresh code after expiry/error
  const [attempt, setAttempt] = useState(0)
  const [activeCode, setActiveCode] = useState<string | null>(null)
  const [codeOrigin, setCodeOrigin] = useState<CodeOrigin | null>(null)
  const [status, setStatus] = useState<TgLoginStatus | null>(null)
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [timeLeftStr, setTimeLeftStr] = useState<string | null>(null)

  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [showTokenInput, setShowTokenInput] = useState(false)
  const [token, setToken] = useState("")
  const [isTokenSubmitting, setIsTokenSubmitting] = useState(false)

  useEffect(() => {
    if (user) navigate({ to: "/" })
  }, [user, navigate])

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current)
    }
  }, [])

  // Acquire a code to wait on: reuse the bot-minted one, otherwise mint a
  // fresh one and wait for the user to send it to the bot.
  useEffect(() => {
    if (botCode) {
      setActiveCode(botCode)
      setCodeOrigin("bot")
      setStatus("waiting")
      return
    }
    const lifecycle = { cancelled: false as boolean }
    void startTgLogin().then((res) => {
      if (lifecycle.cancelled) return
      if (!res) {
        setStatus("error")
        return
      }
      setActiveCode(res.code)
      setCodeOrigin("web")
      setExpiresAt(Date.now() + res.expiresIn * 1000)
      setStatus("waiting")
    })
    return () => {
      lifecycle.cancelled = true
    }
  }, [botCode, attempt])

  // Countdown timer for code expiry
  useEffect(() => {
    if (!expiresAt || status !== "waiting") {
      setTimeLeftStr(null)
      return
    }

    function updateTimer() {
      if (!expiresAt) return
      const diffSec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000))
      if (diffSec <= 0) {
        setStatus("expired")
        setTimeLeftStr(null)
        return
      }
      const mins = Math.floor(diffSec / 60)
      const secs = diffSec % 60
      setTimeLeftStr(mins > 0 ? `~${mins} мин` : `${secs} с`)
    }

    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [expiresAt, status])

  // Poll the code until the bot claims it (or it expires). The cancelled-ref
  // is checked once per closure: TS narrows repeated reads of the same flag
  // to `false` (cross-closure mutation is invisible to its flow analysis),
  // which trips no-unnecessary-condition.
  const pollCancelledRef = useRef(false)
  useEffect(() => {
    if (!activeCode || status !== "waiting") return
    const code = activeCode
    pollCancelledRef.current = false
    let timer: ReturnType<typeof setTimeout> | null = null

    async function finishLogin() {
      // The access-token cookie is set; refresh auth state and let the
      // [user] effect navigate.
      const result = await refetch()
      if (pollCancelledRef.current) return
      if (!result.data) {
        setStatus("error")
      }
    }

    async function poll() {
      const res = await pollTgLogin(code)
      if (pollCancelledRef.current) return
      if (res === "gone") {
        setStatus("expired")
        return
      }
      if (res === "pending") {
        timer = setTimeout(poll, POLL_INTERVAL_MS)
        return
      }
      void finishLogin()
    }

    void poll()
    return () => {
      pollCancelledRef.current = true
      if (timer) clearTimeout(timer)
    }
  }, [activeCode, status, refetch])

  function retryWithNewCode() {
    setBotCode(null)
    setActiveCode(null)
    setCodeOrigin(null)
    setStatus(null)
    setExpiresAt(null)
    setTimeLeftStr(null)
    setAttempt((a) => a + 1)
    if (searchCode) {
      void navigate({ to: "/login", search: {}, replace: true })
    }
  }

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Скопировано в буфер обмена")
    } catch {
      toast.error("Не удалось скопировать")
    }
  }

  async function handleTokenSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = token.trim()
    if (!trimmed) return

    setIsTokenSubmitting(true)
    try {
      window.localStorage.setItem("auth-token", trimmed)
      const result = await refetch()
      if (result.data) {
        toast.success("Вход выполнен")
        void navigate({ to: "/" })
      } else {
        window.localStorage.removeItem("auth-token")
        toast.error("Недействительный ключ авторизации")
      }
    } catch {
      window.localStorage.removeItem("auth-token")
      toast.error("Ошибка при проверке ключа")
    } finally {
      setIsTokenSubmitting(false)
    }
  }

  const botUsername = env.VITE_BOT_USERNAME
  const deepLink =
    activeCode && botUsername
      ? `https://t.me/${botUsername}?start=${activeCode}`
      : null

  return (
    <main className="flex flex-1 flex-col items-center justify-center p-4 bg-slate-800 text-white sm:p-6">
      <div className="w-full max-w-sm rounded-2xl border border-slate-700/60 bg-slate-900/80 p-6 shadow-2xl backdrop-blur-sm sm:p-8 flex flex-col gap-2">
        <div className="flex flex-col items-center text-center gap-2">
          <img
            src="/ssau-sched.png"
            alt="SSAU-Schedule"
            className="h-16 w-16"
          />
          <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
            Вход в аккаунт
          </h1>
          <p className="mt-1.5 text-xs text-slate-400 sm:text-sm">
            {codeOrigin === "bot" && "Завершаем вход через Telegram"}
          </p>
        </div>

        {/* Status: Loading initial code */}
        {status === null && (
          <div className="flex flex-col items-center justify-center gap-3 py-4 text-center">
            <LoaderCircleIcon className="h-7 w-7 animate-spin text-slate-400" />
            <p className="text-xs text-slate-400">Подготовка авторизации...</p>
          </div>
        )}

        {/* Status: Bot origin waiting */}
        {status === "waiting" && codeOrigin === "bot" && (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <div className="relative flex items-center justify-center">
              <LoaderCircleIcon className="h-9 w-9 animate-spin text-[#36f3ff]" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-200">
                Подтверждение входа...
              </p>
              <p className="text-xs text-slate-400">
                Ожидаем подтверждения сессии в Telegram
              </p>
            </div>
          </div>
        )}

        {/* Status: Web origin waiting */}
        {status === "waiting" && codeOrigin === "web" && activeCode && (
          <div className="flex flex-col gap-4">
            {deepLink && (
              <a
                href={deepLink}
                target="_blank"
                rel="noreferrer"
                className="w-full"
              >
                <Button
                  size="lg"
                  className="w-full gap-2.5 text-white font-medium transition-all hover:border-blue-500 cursor-pointer"
                >
                  <TelegramIcon className="h-5 w-5" />
                  <span>Войти через бота</span>
                  <ExternalLinkIcon className="ml-auto h-4 w-4 opacity-70" />
                </Button>
              </a>
            )}

              <div className="flex flex-col rounded-lg bg-slate-900 px-3 py-2 border-2 gap-2 cursor-pointer transition-all hover:border-blue-500" 
              onClick={()=>handleCopy(`/start ${activeCode}`)}>
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {deepLink ? "Или отправьте боту комманду" : "Отправьте боту комманду"}
                  </span>
                  {timeLeftStr && (
                    <span className="font-mono text-[11px] text-slate-400">
                      {timeLeftStr}
                    </span>
                  )}
                </div>
                <code className="font-mono text-sm font-semibold tracking-wider text-slate-100 select-all">
                  {`/start ${activeCode}`}
                </code>
              </div>


            <div className="flex items-center justify-center gap-2 text-xs text-slate-400">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#36f3ff]" />
              </span>
              <span>Ожидание подтверждения...</span>
            </div>
          </div>
        )}

        {/* Status: Expired or Error */}
        {(status === "expired" || status === "error") && (
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-500/10 text-red-400 border border-red-500/20">
              <AlertCircleIcon className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-200">
                {status === "expired"
                  ? "Срок действия кода истёк"
                  : "Не удалось получить код"}
              </p>
              <p className="text-xs text-slate-400 max-w-xs">
                {status === "expired"
                  ? "Код авторизации устарел или уже был использован."
                  : "Проверьте подключение к интернету или попробуйте снова."}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={retryWithNewCode}
              className="gap-2 border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
            >
              <RefreshCwIcon className="h-3.5 w-3.5" />
              <span>Получить новый код</span>
            </Button>
          </div>
        )}

        {/* Collapsible token input */}
        <div className="border-t border-slate-800/80 pt-4">
          <Collapsible open={showTokenInput} onOpenChange={setShowTokenInput}>
            <div className="flex justify-center">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-300 transition-colors cursor-pointer"
                >
                  <KeyRoundIcon className="h-3 w-3" />
                  <span>Вход по токену</span>
                </button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="mt-3">
              <form onSubmit={handleTokenSubmit} className="flex gap-2">
                <Input
                  type="password"
                  placeholder="Токен авторизации"
                  className="h-8 text-xs font-mono bg-slate-950/50 border-slate-700 text-slate-200"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  disabled={isTokenSubmitting}
                />
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 px-3 text-xs"
                  disabled={!token.trim() || isTokenSubmitting}
                >
                  {isTokenSubmitting ? (
                    <LoaderCircleIcon className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckIcon className="h-3.5 w-3.5" />
                  )}
                </Button>
              </form>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </div>
    </main>
  )
}
