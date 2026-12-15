import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { CheckIcon, ExternalLinkIcon, LoaderCircleIcon } from "lucide-react"
import z from "zod"
import { isTMA } from "@tma.js/sdk-react"
import useAuth, { useAuthState } from "@/client/hooks/useAuth"
import { pollTgLogin, startTgLogin } from "@/client/api/api"
import { env } from "@/client/env"
import { Input } from "@/client/components/ui/input"
import { Button } from "@/client/components/ui/button"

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
  const [minutesLeft, setMinutesLeft] = useState<number | null>(null)
  const [token, setToken] = useState("")

  useEffect(() => {
    if (user) navigate({ to: "/" })
  }, [user])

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
      setMinutesLeft(Math.max(1, Math.ceil(res.expiresIn / 60)))
      setStatus("waiting")
    })
    return () => {
      lifecycle.cancelled = true
    }
  }, [botCode, attempt])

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
    setAttempt((a) => a + 1)
  }

  const botUsername = env.VITE_BOT_USERNAME
  const deepLink =
    activeCode && botUsername
      ? `https://t.me/${botUsername}?start=${activeCode}`
      : null

  return (
    <main className="flex flex-1 flex-col items-center justify-stretch gap-4 bg-slate-800 py-4 text-center text-xl text-white sm:px-2 sm:text-2xl">
      <h1>Вход в SSAU-Schedule</h1>

      <section className="flex w-full max-w-lg flex-col items-center gap-3">
        <h2>Вход через Telegram</h2>

        {status === "waiting" && codeOrigin === "bot" && (
          <div className="flex flex-col items-center gap-2">
            <LoaderCircleIcon size={48} className="animate-spin text-slate-400" />
            <p>Авторизуем вас в веб приложении...</p>
          </div>
        )}

        {status === "waiting" && codeOrigin === "web" && activeCode && (
          <div className="flex flex-col items-center gap-2">
            {deepLink && (
              <a href={deepLink} target="_blank" rel="noreferrer">
                <Button className="flex items-center gap-2">
                  Войти через Telegram <ExternalLinkIcon />
                </Button>
              </a>
            )}
            {deepLink ? (
              <p>
                Или отправьте боту код:{" "}
                <code className="font-mono">{activeCode}</code>
              </p>
            ) : (
              <p>
                Отправьте боту команду{" "}
                <code className="font-mono">/start {activeCode}</code>
              </p>
            )}
            <p className="text-base text-slate-400">
              Код действителен ~{minutesLeft} мин. Ожидание подтверждения...
            </p>
          </div>
        )}

        {(status === "expired" || status === "error") && (
          <div className="flex flex-col items-center gap-2">
            <p>
              {status === "expired"
                ? "Срок действия кода истёк или он уже был использован."
                : "Не удалось получить код. Проверьте соединение с сервером."}
            </p>
            <Button onClick={retryWithNewCode}>Получить новый код</Button>
          </div>
        )}
      </section>

      <section className="flex w-full max-w-lg flex-col items-center gap-2">
        <a className="max-w-lg text-wrap">
          На данный момент функционал вне телеграма по логину+паролю недоступен.
          Следите за обновлениями :D
        </a>
        <a>Зато доступен вход по ключу. Как получить ключ? А пока никак :)</a>
        <div className="flex w-[50%] flex-row items-center justify-stretch gap-2">
          <Input
            placeholder="Ключ"
            className=""
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
          <Button onClick={confirm}>
            <CheckIcon />
          </Button>
        </div>
      </section>
    </main>
  )

  function confirm() {
    if (token) window.localStorage.setItem("auth-token", token)

    navigate({ to: "." })
  }
}
