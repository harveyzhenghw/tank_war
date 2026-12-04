import { useEffect } from 'react'

interface WakeLockSentinelLike {
  release(): Promise<void>
}

type WakeLockNavigator = Navigator & {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>
  }
}

/**
 * Ask the browser to keep the screen on while a match is running.
 *
 * Wake Lock is best-effort: iOS Safari does not expose it, and the browser
 * releases the lock whenever the page is hidden. We re-request on visibility
 * changes and fail silently, so the game still works without it.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return

    let sentinel: WakeLockSentinelLike | null = null
    let disposed = false

    const request = async () => {
      if (disposed || document.visibilityState !== 'visible') return
      const wakeLock = (navigator as WakeLockNavigator).wakeLock
      if (!wakeLock) return
      try {
        sentinel = await wakeLock.request('screen')
      } catch {
        sentinel = null
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void request()
    }

    void request()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      if (sentinel) {
        void sentinel.release().catch(() => {
          // The browser already released it; nothing to do.
        })
        sentinel = null
      }
    }
  }, [active])
}
