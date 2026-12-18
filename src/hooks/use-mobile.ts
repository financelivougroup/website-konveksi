import * as React from "react"

const MOBILE_BREAKPOINT = 768

export function useIsMobile(includePhoneLandscape = false) {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const portrait = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`
    const landscape = '(orientation: landscape) and (max-height: 500px) and (max-width: 1024px) and (pointer: coarse)'
    const mql = window.matchMedia(includePhoneLandscape ? `${portrait}, ${landscape}` : portrait)
    const onChange = () => setIsMobile(mql.matches)
    mql.addEventListener("change", onChange)
    onChange()
    return () => mql.removeEventListener("change", onChange)
  }, [includePhoneLandscape])

  return !!isMobile
}
