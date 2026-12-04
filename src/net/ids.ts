import type { PlayerId, RoomCode } from './types'

/**
 * Room codes deliberately omit 0/O/1/I so they survive being read aloud or
 * typed on a phone keyboard.
 */
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const ROOM_CODE_LENGTH = 4

const PLAYER_ID_KEY = 'drazen-games.player-id'
const PLAYER_ID_PREFIX = 'drazen-games-'

let memoryPlayerId: string | null = null

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return bytes
}

function randomFromAlphabet(length: number, alphabet: string): string {
  const bytes = randomBytes(length)
  let value = ''
  for (const byte of bytes) value += alphabet[byte % alphabet.length]
  return value
}

/** Uppercase and strip separators from a user-entered room code. */
export function normalizeRoomCode(value: string): RoomCode {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function isValidRoomCode(value: string): boolean {
  if (value.length !== ROOM_CODE_LENGTH) return false
  for (const char of value) {
    if (!ROOM_ALPHABET.includes(char)) return false
  }
  return true
}

export function makeRoomCode(): RoomCode {
  return randomFromAlphabet(ROOM_CODE_LENGTH, ROOM_ALPHABET)
}

/** Display form for a 4-character code, e.g. `AB7K`. */
export function formatRoomCode(code: string | null): string {
  if (!code) return ''
  return normalizeRoomCode(code)
}

/** Turn a human game name into a PeerJS-safe slug. */
export function gameSlug(game: string): string {
  const slug = game
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.length > 0 ? slug : 'game'
}

export function hostPeerId(game: string, code: RoomCode): string {
  return `${PLAYER_ID_PREFIX}${gameSlug(game)}-${code}`
}

/**
 * Clients need a discoverable peer ID so a future host can accept a rejoin.
 * The stable player ID is part of it; the nonce prevents an old, half-closed
 * peer from blocking a fresh connection.
 */
export function clientPeerId(
  game: string,
  code: RoomCode,
  playerId: PlayerId,
): string {
  return `${PLAYER_ID_PREFIX}${gameSlug(game)}-${code}-${playerId}-${randomFromAlphabet(4, 'abcdefghijklmnopqrstuvwxyz0123456789')}`
}

function readStorage(storage: Storage | undefined): string | null {
  if (!storage) return null
  try {
    return storage.getItem(PLAYER_ID_KEY)
  } catch {
    return null
  }
}

function writeStorage(storage: Storage | undefined, value: string): void {
  if (!storage) return
  try {
    storage.setItem(PLAYER_ID_KEY, value)
  } catch {
    // Private browsing or a full quota: fall back to the in-memory ID.
  }
}

/**
 * A stable, device-local player ID. It survives reloads and rejoins, which is
 * what lets the host keep a slot warm while a phone sleeps or changes network.
 */
export function getStablePlayerId(storage?: Storage): PlayerId {
  const target =
    storage ??
    (typeof localStorage !== 'undefined' ? localStorage : undefined)
  const stored = readStorage(target)
  if (stored && /^[a-z0-9]{8,40}$/.test(stored)) return stored

  if (memoryPlayerId) {
    writeStorage(target, memoryPlayerId)
    return memoryPlayerId
  }
  const created = `p${randomFromAlphabet(11, 'abcdefghijklmnopqrstuvwxyz0123456789')}`
  memoryPlayerId = created
  writeStorage(target, created)
  return created
}

export function makePlayerId(): PlayerId {
  return `p${randomFromAlphabet(11, 'abcdefghijklmnopqrstuvwxyz0123456789')}`
}

export function isPlayerId(value: unknown): value is PlayerId {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/.test(value)
}
