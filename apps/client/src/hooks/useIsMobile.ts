import { useEffect, useState } from "react"

export function useIsMobile(MOBILE_BREAKPOINT = 768) {
  // Initialize synchronously so the first paint already uses the right layout
  // (the SPA has no SSR, so window is always available).
  const [isMobile, setIsMobile] = useState(
    () => window.innerWidth < MOBILE_BREAKPOINT,
  )

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)

    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }

    mql.addEventListener("change", onChange)

    return () => {
      mql.removeEventListener("change", onChange)
    }
  }, [MOBILE_BREAKPOINT])

  return !!isMobile
}
