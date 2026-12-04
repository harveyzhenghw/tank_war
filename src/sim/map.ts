import type { Rect } from '../engine/math'

/** Logical arena size. The canvas is always rendered at this resolution. */
export const ARENA_WIDTH = 800
export const ARENA_HEIGHT = 600

export const TANK_RADIUS = 18
export const BULLET_RADIUS = 4

/** Symmetric cover. Everything is mirrored through the arena centre. */
export const WALLS: Rect[] = [
  { x: 330, y: 88, w: 140, h: 42 },
  { x: 330, y: 470, w: 140, h: 42 },
  { x: 330, y: 252, w: 140, h: 96 },
  { x: 180, y: 180, w: 70, h: 70 },
  { x: 550, y: 350, w: 70, h: 70 },
  { x: 180, y: 350, w: 70, h: 70 },
  { x: 550, y: 180, w: 70, h: 70 },
]

export interface SpawnPoint {
  x: number
  y: number
  angle: number
}

/**
 * Four spawns, one per corner/edge. The north and south points sit outside the
 * horizontal cover bands so a tank never starts inside a wall.
 */
export const SPAWNS: readonly SpawnPoint[] = [
  { x: 110, y: 300, angle: 0 },
  { x: 690, y: 300, angle: Math.PI },
  { x: 400, y: 55, angle: Math.PI / 2 },
  { x: 400, y: 545, angle: -Math.PI / 2 },
]

export const PLAYER_COLORS = ['#63d1b4', '#e9b949', '#7aa2f7', '#e06c9f'] as const

export function playerColor(colorIndex: number): string {
  return PLAYER_COLORS[colorIndex % PLAYER_COLORS.length]
}

export function spawnFor(index: number): SpawnPoint {
  return SPAWNS[index % SPAWNS.length]
}
