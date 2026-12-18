import { useEffect, useRef, useState } from 'react'
import type { Room } from '../net/types'
import {
  describeConditions,
  type NetworkConditions,
} from '../net/simulate'
import type { ConnectionState } from '../online/useConnectionState'
import type { InputHealth } from '../online/useOnlineMatch'

interface NetSample {
  sentPerSec: number
  receivedPerSec: number
  rttMs: number | null
  bytesSent: number
  bytesReceived: number
  messagesSent: number
  messagesReceived: number
  messagesDropped: number
  peers: number
  epoch: number
  phase: string
  signaling: string
  isHost: boolean
  hostId: string
  myId: string
}

interface NetDebugOverlayProps {
  open: boolean
  onClose: () => void
  room: Room | null
  getStats: () => { sentPerSec: number; receivedPerSec: number }
  getInputHealth: () => InputHealth | null
  conditions: NetworkConditions | null
  relayOnly: boolean
  connection: ConnectionState
}

function readSample(
  room: Room | null,
  getStats: () => { sentPerSec: number; receivedPerSec: number },
): NetSample {
  const net = getStats()
  const stats = room?.stats
  return {
    sentPerSec: net.sentPerSec,
    receivedPerSec: net.receivedPerSec,
    rttMs: stats?.rttMs ?? null,
    bytesSent: stats?.bytesSent ?? 0,
    bytesReceived: stats?.bytesReceived ?? 0,
    messagesSent: stats?.messagesSent ?? 0,
    messagesReceived: stats?.messagesReceived ?? 0,
    messagesDropped: stats?.messagesDropped ?? 0,
    peers: stats?.peers ?? 0,
    epoch: stats?.epoch ?? 0,
    phase: room?.status.phase ?? 'idle',
    signaling: room?.status.signaling ?? 'closed',
    isHost: room?.isHost ?? false,
    hostId: room?.hostId ?? '',
    myId: room?.myId ?? '',
  }
}

function kib(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`
}

/**
 * Netcode debug overlay.
 *
 * Open it with `?debug=1` or by tapping the screen with three fingers. It only
 * reports values the room layer actually measures; there are no invented
 * "quality" scores.
 */
export function NetDebugOverlay({
  open,
  onClose,
  room,
  getStats,
  getInputHealth,
  conditions,
  relayOnly,
  connection,
}: NetDebugOverlayProps) {
  const [sample, setSample] = useState<NetSample | null>(null)
  const [inputHealth, setInputHealth] = useState<InputHealth | null>(null)
  const getStatsRef = useRef(getStats)
  const getInputHealthRef = useRef(getInputHealth)
  getStatsRef.current = getStats
  getInputHealthRef.current = getInputHealth

  useEffect(() => {
    if (!open) return
    const read = () => {
      setSample(readSample(room, getStatsRef.current))
      setInputHealth(getInputHealthRef.current())
    }
    read()
    const timer = window.setInterval(read, 250)
    return () => window.clearInterval(timer)
  }, [open, room])

  if (!open) return null

  const rows: Array<[string, string]> = sample
    ? [
        ['Role', sample.isHost ? 'HOST' : 'GUEST'],
        ['Phase', `${sample.phase} / ${sample.signaling}`],
        ['Epoch', String(sample.epoch)],
        ['Host', sample.hostId || '—'],
        ['Me', sample.myId || '—'],
        ['Peers', String(sample.peers)],
        ['RTT', sample.rttMs === null ? '—' : `${sample.rttMs} ms`],
        ['Out', `${sample.sentPerSec} B/s · ${kib(sample.bytesSent)}`],
        ['In', `${sample.receivedPerSec} B/s · ${kib(sample.bytesReceived)}`],
        [
          'Messages',
          `${sample.messagesSent} sent · ${sample.messagesReceived} recv · ${sample.messagesDropped} dropped`,
        ],
        [
          'Network',
          `${connection.online ? 'online' : 'OFFLINE'}${
            connection.effectiveType ? ` · ${connection.effectiveType}` : ''
          }`,
        ],
        ['Simulator', conditions ? describeConditions(conditions) : 'off'],
        ['ICE', relayOnly ? 'relay only (TURN)' : 'normal'],
      ]
    : []

  if (inputHealth) {
    rows.push([
      'Input',
      inputHealth.role === 'host'
        ? `session ${inputHealth.session}`
        : `session ${inputHealth.session} · sent ${inputHealth.sent} · ack ${inputHealth.acked}`,
    ])
    if (inputHealth.role === 'guest') {
      rows.push([
        'Input age',
        inputHealth.sentAgeMs === null ? '—' : `${Math.round(inputHealth.sentAgeMs)} ms`,
      ])
      if (inputHealth.warning) rows.push(['Controls', 'STALE — waiting for ack'])
    } else {
      for (const peer of inputHealth.peers) {
        rows.push([
          `Peer ${peer.id.slice(0, 6)}`,
          `session ${peer.session ?? '—'} · seq ${peer.seq} · ${
            peer.ageMs === null ? 'no input' : `${Math.round(peer.ageMs)} ms`
          }`,
        ])
      }
    }
  }

  return (
    <aside className="net-debug" aria-label="Network debug overlay">
      <header>
        <span>NET DEBUG</span>
        <button type="button" onClick={onClose} aria-label="Close debug overlay">
          ×
        </button>
      </header>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {conditions && (
        <p className="net-debug-note">
          Simulator applies to gameplay messages only; heartbeats stay reliable.
        </p>
      )}
    </aside>
  )
}
