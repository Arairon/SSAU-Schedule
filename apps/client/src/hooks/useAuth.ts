import z from "zod"
import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"

import { create } from "zustand"
import { getCurrentUser } from "@/client/api/api"

export const UserSchema = z.object({
  id: z.number(),
  tgId: z.coerce.bigint(),
  staffId: z.number().nullable(),
  // username: z.string().nullable(),
  // password: z.string().nullable(),
  fullname: z.string().nullable(),
  groupId: z.number().nullable(),
  group: z.object({
    id: z.number(),
    name: z.string(),
  }).nullable(),
  authCookie: z.boolean(), // Redacted
  authCookieExpiresAt: z.coerce.date(),
  sessionExpiresAt: z.coerce.date(),
  preferences: z.unknown().nullable().default({}),
  subgroup: z.number().nullable(),
  lastActive: z.coerce.date(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
})
export type UserInfo = z.infer<typeof UserSchema>

interface AuthData {
  isLoading: boolean
  user: UserInfo | null
  error: string

  setUserInfo: (userInfo: UserInfo | null) => void
  setIsLoading: (value: boolean) => void
  setError: (error: string) => void
  reset: () => void
}

const USER_CACHE_KEY = "user-cache"
const USER_CACHE_TTL = 5 * 60 * 1000

function cacheUser(user: UserInfo) {
  localStorage.setItem(
    USER_CACHE_KEY,
    JSON.stringify({
      user: { ...user, tgId: user.tgId.toString() },
      expiresAt: new Date(Date.now() + USER_CACHE_TTL),
    }),
  )
}

function getCachedUser(): UserInfo | null {
  const cached = localStorage.getItem(USER_CACHE_KEY)
  if (!cached) return null

  try {
    const { user, expiresAt } = JSON.parse(cached)
    if (new Date(expiresAt) > new Date()) {
      // Cached JSON is untrusted: re-validate it against the schema.
      return UserSchema.parse(user)
    }
  } catch (e) {
    console.error("Failed to parse cached user:", e)
  }

  return null
}

export const useAuthState = create<AuthData>((set) => ({
  // Hydrate synchronously from the cache so route beforeLoad guards see the
  // user right away on reload instead of bouncing through /login.
  isLoading: true,
  user: getCachedUser(),
  error: "",

  setUserInfo: (userInfo) => set({ user: userInfo }),
  setIsLoading: (value) => set({ isLoading: value }),
  setError: (error) => set({ error }),
  reset: () => set({ user: null, error: "", isLoading: true }),
}))

/** Drop the cached user and reset the auth store (e.g. on logout). */
export function clearAuthCache() {
  localStorage.removeItem(USER_CACHE_KEY)
  useAuthState.getState().reset()
}

export default function useAuth() {
  const { isLoading, user, error, setUserInfo, setIsLoading, setError } =
    useAuthState()

  const query = useQuery({
    queryKey: ["auth", "currentUser"],
    queryFn: async () => {
      const cachedUser = getCachedUser()
      if (cachedUser) return cachedUser

      const res = await getCurrentUser()
      if (!res) return null

      const fetchedUser = UserSchema.parse(res)
      cacheUser(fetchedUser)
      return fetchedUser
    },
  })

  // Mirror query state into the zustand store from effects, not from inside
  // queryFn (side effects there run on every revalidation and retry).
  useEffect(() => {
    setIsLoading(query.isPending)
  }, [query.isPending, setIsLoading])

  useEffect(() => {
    if (query.data === undefined) return
    if (query.data) {
      setUserInfo(query.data)
      setError("")
    } else {
      setUserInfo(null)
      setError("Failed to fetch user info")
    }
  }, [query.data, setUserInfo, setError])

  useEffect(() => {
    if (query.isError) {
      setUserInfo(null)
      setError("Failed to fetch user info")
    }
  }, [query.isError, setUserInfo, setError])

  return { isLoading, user, error, refetch: query.refetch }
}
