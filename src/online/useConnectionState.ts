import { useEffect, useState } from 'react'

interface NetworkInformationLike {
  effectiveType?: string
  downlink?: number
  rtt?: number
  addEventListener?: (type: 'change', listener: () => void) => void
  removeEventListener?: (type: 'change', listener: () => void) => void
}

type NavigatorWithConnection = Navigator & {
  connection?: NetworkInformationLike
}

export interface ConnectionState {
  online: boolean
  effectiveType: string | null
  downlinkMbps: number | null
}

function connectionInfo(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined
  return (navigator as NavigatorWithConnection).connection
}

function read(): ConnectionState {
  const connection = connectionInfo()
  return {
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    effectiveType: connection?.effectiveType ?? null,
    downlinkMbps:
      typeof connection?.downlink === 'number' ? connection.downlink : null,
  }
}

/**
 * Track browser online/offline state and Network Information changes. The room
 * layer owns reconnection; this hook only drives honest user-facing status.
 */
export function useConnectionState(): ConnectionState {
  const [state, setState] = useState<ConnectionState>(read)

  useEffect(() => {
    const update = () => setState(read())
    const connection = connectionInfo()

    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    connection?.addEventListener?.('change', update)

    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
      connection?.removeEventListener?.('change', update)
    }
  }, [])

  return state
}
