import { describe, expect, it } from 'vitest'
import {
  ROOM_CODE_LENGTH,
  clientPeerId,
  formatRoomCode,
  gameSlug,
  getStablePlayerId,
  hostPeerId,
  isPlayerId,
  isValidRoomCode,
  makeRoomCode,
  normalizeRoomCode,
} from '../src/net/ids'

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

describe('room codes', () => {
  it('creates 4-character codes without ambiguous characters', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = makeRoomCode()
      expect(code).toHaveLength(ROOM_CODE_LENGTH)
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]+$/)
      expect(code).not.toMatch(/[01OI]/)
      expect(isValidRoomCode(code)).toBe(true)
    }
  })

  it('normalizes user input', () => {
    expect(normalizeRoomCode(' ab-7k ')).toBe('AB7K')
    expect(formatRoomCode('ab7k')).toBe('AB7K')
    expect(formatRoomCode(null)).toBe('')
  })

  it('rejects malformed codes', () => {
    expect(isValidRoomCode('ABC')).toBe(false)
    expect(isValidRoomCode('ABCDE')).toBe(false)
    expect(isValidRoomCode('AB0K')).toBe(false)
    expect(isValidRoomCode('ABIK')).toBe(false)
  })
})

describe('player IDs', () => {
  it('persists a stable ID in storage', () => {
    const storage = new MemoryStorage()
    const first = getStablePlayerId(storage)
    const second = getStablePlayerId(storage)
    expect(first).toBe(second)
    expect(isPlayerId(first)).toBe(true)
  })

  it('replaces a malformed stored ID', () => {
    const storage = new MemoryStorage()
    storage.setItem('drazen-games.player-id', 'not valid!')
    const id = getStablePlayerId(storage)
    expect(isPlayerId(id)).toBe(true)
    expect(storage.getItem('drazen-games.player-id')).toBe(id)
  })
})

describe('peer IDs', () => {
  it('prefixes host and client IDs for the game namespace', () => {
    expect(gameSlug('Tank War')).toBe('tank-war')
    expect(hostPeerId('Tank War', 'AB7K')).toBe(
      'drazen-games-tank-war-AB7K',
    )
    const client = clientPeerId('Tank War', 'AB7K', 'pabcdefghijk')
    expect(client.startsWith('drazen-games-tank-war-AB7K-pabcdefghijk-')).toBe(
      true,
    )
    expect(client).toMatch(/^[a-zA-Z0-9][a-zA-Z0-9_-]+[a-zA-Z0-9]$/)
  })
})
