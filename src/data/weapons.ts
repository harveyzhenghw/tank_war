import type { HomingState, Tank, WeaponId } from '../engine/types'
import { BOT_AMMO } from './balance'

export interface WeaponDef {
  id: WeaponId
  name: string
  short: string
  damage: number
  speed: number
  cooldown: number
  /** Starting reserve. `null` means unlimited. */
  ammo: number | null
  /** Hard reserve cap. `null` means unlimited. */
  maxAmmo: number | null
  /** Rounds restored by an ammo pickup. */
  refill: number
  radius: number
  life: number
  pellets: number
  spread: number
  splash: number
  pierce: number
  color: string
  tracer: string
  kick: number
  sfx: 'cannon' | 'mg' | 'rocket' | 'spread' | 'rail' | 'plasma' | 'flame'
  auto: boolean
  barrel: number
  homing?: Omit<HomingState, 'targetId'>
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  cannon: {
    id: 'cannon',
    name: 'Cannon',
    short: 'CAN',
    damage: 32,
    speed: 560,
    cooldown: 0.72,
    ammo: null,
    maxAmmo: null,
    refill: 0,
    radius: 4,
    life: 2.4,
    pellets: 1,
    spread: 0,
    splash: 0,
    pierce: 0,
    color: '#f2c14e',
    tracer: '#f8e6a0',
    kick: 6,
    sfx: 'cannon',
    auto: false,
    barrel: 27,
  },
  mg: {
    id: 'mg',
    name: 'Machine Gun',
    short: 'MG',
    damage: 6,
    speed: 820,
    cooldown: 0.08,
    ammo: 160,
    maxAmmo: 160,
    refill: 50,
    radius: 2.4,
    life: 1.15,
    pellets: 1,
    spread: 0.035,
    splash: 0,
    pierce: 0,
    color: '#ffe08a',
    tracer: '#fff3c4',
    kick: 1.2,
    sfx: 'mg',
    auto: true,
    barrel: 23,
  },
  rocket: {
    id: 'rocket',
    name: 'Rocket',
    short: 'RKT',
    damage: 46,
    speed: 340,
    cooldown: 1.6,
    ammo: 6,
    maxAmmo: 6,
    refill: 2,
    radius: 5,
    life: 3.2,
    pellets: 1,
    spread: 0,
    splash: 76,
    pierce: 0,
    color: '#ff8a4c',
    tracer: '#ffc59b',
    kick: 8,
    sfx: 'rocket',
    auto: false,
    barrel: 27,
  },
  spread: {
    id: 'spread',
    name: 'Scatter',
    short: 'SCT',
    damage: 9,
    speed: 620,
    cooldown: 1.05,
    ammo: 18,
    maxAmmo: 18,
    refill: 6,
    radius: 2.6,
    life: 0.68,
    pellets: 5,
    spread: 0.36,
    splash: 0,
    pierce: 0,
    color: '#b7e28a',
    tracer: '#e6ffcc',
    kick: 5,
    sfx: 'spread',
    auto: false,
    barrel: 25,
  },
  rail: {
    id: 'rail',
    name: 'Railgun',
    short: 'RAIL',
    damage: 85,
    speed: 1500,
    cooldown: 2.4,
    ammo: 4,
    maxAmmo: 4,
    refill: 1,
    radius: 3,
    life: 1.4,
    pellets: 1,
    spread: 0.006,
    splash: 0,
    pierce: 2,
    color: '#8fe8ff',
    tracer: '#d6f8ff',
    kick: 7,
    sfx: 'rail',
    auto: false,
    barrel: 30,
  },
  plasma: {
    id: 'plasma',
    name: 'Plasma',
    short: 'PLS',
    damage: 58,
    speed: 430,
    cooldown: 1.9,
    ammo: 6,
    maxAmmo: 6,
    refill: 2,
    radius: 6,
    life: 3.2,
    pellets: 1,
    spread: 0.01,
    splash: 105,
    pierce: 0,
    color: '#c084fc',
    tracer: '#e9d5ff',
    kick: 7,
    sfx: 'plasma',
    auto: false,
    barrel: 28,
  },
  flame: {
    id: 'flame',
    name: 'Flamer',
    short: 'FLM',
    damage: 4,
    speed: 320,
    cooldown: 0.055,
    ammo: 120,
    maxAmmo: 120,
    refill: 40,
    radius: 2.2,
    life: 0.42,
    pellets: 1,
    spread: 0.16,
    splash: 0,
    pierce: 0,
    color: '#ff9a4d',
    tracer: '#ffd2a1',
    kick: 0.8,
    sfx: 'flame',
    auto: true,
    barrel: 24,
  },
  guided: {
    id: 'guided',
    name: 'Guided Missile',
    short: 'GUD',
    damage: 54,
    speed: 300,
    cooldown: 2.2,
    ammo: 4,
    maxAmmo: 4,
    refill: 1,
    radius: 5,
    life: 3.6,
    pellets: 1,
    spread: 0,
    splash: 90,
    pierce: 0,
    color: '#67e8b0',
    tracer: '#c9ffe8',
    kick: 8,
    sfx: 'rocket',
    auto: false,
    barrel: 28,
    homing: { turnRate: 2.4, range: 620, fuel: 2.6 },
  },
  mortar: {
    id: 'mortar',
    name: 'Mortar',
    short: 'MTR',
    damage: 38,
    speed: 250,
    cooldown: 1.8,
    ammo: 5,
    maxAmmo: 5,
    refill: 2,
    radius: 6,
    life: 2.6,
    pellets: 1,
    spread: 0.02,
    splash: 130,
    pierce: 0,
    color: '#d9a066',
    tracer: '#ffe0b0',
    kick: 9,
    sfx: 'cannon',
    auto: false,
    barrel: 26,
  },
  laser: {
    id: 'laser',
    name: 'Pulse Laser',
    short: 'LSR',
    damage: 8,
    speed: 1200,
    cooldown: 0.13,
    ammo: 90,
    maxAmmo: 90,
    refill: 30,
    radius: 1.8,
    life: 0.9,
    pellets: 1,
    spread: 0.004,
    splash: 0,
    pierce: 0,
    color: '#7df9ff',
    tracer: '#e0ffff',
    kick: 0.4,
    sfx: 'mg',
    auto: true,
    barrel: 30,
  },
}

/** The four standard weapons every tank starts with. */
export const CORE_WEAPONS: WeaponId[] = ['cannon', 'mg', 'rocket', 'spread']

export const WEAPON_ORDER: WeaponId[] = [
  'cannon',
  'mg',
  'rocket',
  'spread',
  'rail',
  'plasma',
  'flame',
  'guided',
  'mortar',
  'laser',
]

export function isWeaponId(value: string): value is WeaponId {
  return value in WEAPONS
}

/** Store prices for the unlockable weapons. Core weapons are free. */
export const WEAPON_PRICES: Partial<Record<WeaponId, number>> = {
  rail: 280,
  plasma: 320,
  flame: 220,
  guided: 360,
  mortar: 240,
  laser: 300,
}

export const PURCHASABLE_WEAPONS: WeaponId[] = [
  'flame',
  'rail',
  'plasma',
  'guided',
  'mortar',
  'laser',
]

/** Evenly spaced pellet offsets across a symmetric spread arc. */
export function pelletAngles(count: number, spread: number): number[] {
  if (count <= 1 || spread === 0) return [0]
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push((i / (count - 1) - 0.5) * spread)
  return out
}

export function startingAmmo(): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>
  for (const id of WEAPON_ORDER) {
    ammo[id] = WEAPONS[id].ammo ?? Number.POSITIVE_INFINITY
  }
  return ammo
}

/** Every weapon a bot carries starts with BOT_AMMO shots. */
export function botAmmo(weapons: WeaponId[]): Record<WeaponId, number> {
  const ammo = {} as Record<WeaponId, number>
  for (const id of WEAPON_ORDER) {
    ammo[id] = weapons.includes(id) && WEAPONS[id].ammo !== null ? BOT_AMMO : 0
  }
  ammo.cannon = weapons.includes('cannon') ? BOT_AMMO : 0
  return ammo
}

export function ammoCap(id: WeaponId, multiplier = 1): number {
  const max = WEAPONS[id].maxAmmo
  if (max === null) return Number.POSITIVE_INFINITY
  return Math.floor(max * Math.max(1, multiplier))
}

/** Add pickup ammo without ever exceeding the tank's reserve cap. */
export function refillAmmo(tank: Tank): void {
  for (const id of WEAPON_ORDER) {
    const def = WEAPONS[id]
    if (def.maxAmmo === null || def.refill <= 0) continue
    const cap = ammoCap(id, tank.ammoCapMul)
    tank.ammo[id] = Math.min(cap, tank.ammo[id] + def.refill)
  }
}
