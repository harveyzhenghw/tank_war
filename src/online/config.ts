import { MAPS } from '../data/maps'

/** Online match types. All are human-only and run on the host's simulation. */
export type OnlineMode = 'deathmatch' | 'team' | 'elimination'

export interface OnlineConfig {
  mode: OnlineMode
  mapId: string
  /** Kills needed to win a deathmatch or team deathmatch. */
  targetKills: number
  /** Round wins needed to win an elimination series. */
  rounds: number
}

export const DEFAULT_ONLINE_CONFIG: OnlineConfig = {
  mode: 'deathmatch',
  mapId: 'downtown',
  targetKills: 10,
  rounds: 3,
}

/**
 * Maps small enough for the fixed 800 x 600 online arena. Frontier uses a
 * follow camera in single-player, so it is excluded from online play.
 */
export const ONLINE_MAPS = MAPS.filter((map) => map.id !== 'frontier')

const ONLINE_MODE_IDS = new Set<OnlineMode>(['deathmatch', 'team', 'elimination'])
const ONLINE_MAP_IDS = new Set(ONLINE_MAPS.map((map) => map.id))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** Validate a host's untrusted match settings. Returns null when invalid. */
export function normalizeOnlineConfig(raw: unknown): OnlineConfig | null {
  if (!isRecord(raw)) return null
  const { mode, mapId, targetKills, rounds } = raw
  if (typeof mode !== 'string' || !ONLINE_MODE_IDS.has(mode as OnlineMode)) return null
  if (typeof mapId !== 'string' || !ONLINE_MAP_IDS.has(mapId)) return null
  if (!Number.isInteger(targetKills) || (targetKills as number) < 5 || (targetKills as number) > 20) {
    return null
  }
  if (!Number.isInteger(rounds) || (rounds as number) < 1 || (rounds as number) > 5) {
    return null
  }
  return {
    mode: mode as OnlineMode,
    mapId,
    targetKills: targetKills as number,
    rounds: rounds as number,
  }
}

export const ONLINE_MODE_LABEL: Record<OnlineMode, string> = {
  deathmatch: 'Free-for-all',
  team: 'Team deathmatch',
  elimination: 'Elimination rounds',
}

export function onlineRules(config: OnlineConfig): string {
  if (config.mode === 'team') return `Two teams · first to ${config.targetKills} kills`
  if (config.mode === 'elimination') {
    return `One life per round · first to ${config.rounds} round wins`
  }
  return `Everyone for themselves · first to ${config.targetKills} kills`
}
