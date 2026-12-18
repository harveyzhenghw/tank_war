import type { PlayerId } from '../net/types'
import type { InputMessage } from './protocol'

/**
 * Decide whether a remote input belongs to the current input stream.
 *
 * A stable player id can reconnect with a fresh sequence counter. When the
 * session changes, all host-side bookkeeping for that player must be dropped
 * so the new stream is accepted immediately.
 */
export function shouldAcceptInput(
  sessions: Map<PlayerId, number>,
  processed: Map<PlayerId, number>,
  from: PlayerId,
  input: Pick<InputMessage, 'session' | 'seq'>,
  onSessionReset?: () => void,
): boolean {
  const known = sessions.get(from)
  if (known !== undefined && known !== input.session) {
    sessions.delete(from)
    processed.delete(from)
    onSessionReset?.()
  }
  sessions.set(from, input.session)
  return input.seq > (processed.get(from) ?? 0)
}
