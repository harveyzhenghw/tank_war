import { describe, expect, it } from 'vitest'
import type { Tank } from '../src/engine/types'
import {
  WEAPONS,
  WEAPON_ORDER,
  WEAPON_PRICES,
  ammoCap,
  pelletAngles,
  refillAmmo,
  startingAmmo,
} from '../src/data/weapons'

function tankWithAmmo(ammo: Record<string, number>, ammoCapMul = 1): Tank {
  const full = startingAmmo()
  for (const id of WEAPON_ORDER) full[id] = ammo[id] ?? 0
  return { ammo: full, ammoCapMul } as Tank
}

describe('weapons', () => {
  it('defines ten distinct weapons', () => {
    expect(WEAPON_ORDER).toHaveLength(10)
    expect(new Set(WEAPON_ORDER).size).toBe(10)
    for (const id of WEAPON_ORDER) {
      const def = WEAPONS[id]
      expect(def.damage).toBeGreaterThan(0)
      expect(def.speed).toBeGreaterThan(0)
      expect(def.cooldown).toBeGreaterThan(0)
      expect(def.pellets).toBeGreaterThanOrEqual(1)
      expect(def.pierce).toBeGreaterThanOrEqual(0)
      expect(def.maxAmmo === null || def.maxAmmo > 0).toBe(true)
      expect(def.maxAmmo === null || def.refill > 0).toBe(true)
    }
  })

  it('gives the cannon infinite ammo and finite caps to the rest', () => {
    const ammo = startingAmmo()
    expect(ammo.cannon).toBe(Number.POSITIVE_INFINITY)
    expect(WEAPONS.cannon.maxAmmo).toBeNull()
    for (const id of WEAPON_ORDER) {
      if (id === 'cannon') continue
      expect(ammo[id]).toBeGreaterThan(0)
      expect(WEAPONS[id].maxAmmo).toBeGreaterThan(0)
      expect(ammo[id]).toBeLessThanOrEqual(WEAPONS[id].maxAmmo ?? Infinity)
    }
  })

  it('prices the unlockable weapons and includes a guided missile', () => {
    expect(WEAPON_PRICES.rail).toBeGreaterThan(0)
    expect(WEAPON_PRICES.plasma).toBeGreaterThan(0)
    expect(WEAPON_PRICES.flame).toBeGreaterThan(0)
    expect(WEAPON_PRICES.guided).toBeGreaterThan(0)
    expect(WEAPON_PRICES.mortar).toBeGreaterThan(0)
    expect(WEAPON_PRICES.laser).toBeGreaterThan(0)
    expect(WEAPON_PRICES.cannon).toBeUndefined()
    expect(WEAPONS.rail.pierce).toBeGreaterThan(0)
    expect(WEAPONS.guided.homing?.turnRate).toBeGreaterThan(0)
    expect(WEAPONS.guided.homing?.range).toBeGreaterThan(0)
    expect(WEAPONS.guided.homing?.fuel).toBeGreaterThan(0)
  })

  it('spreads pellets symmetrically', () => {
    const angles = pelletAngles(5, 0.4)
    expect(angles).toHaveLength(5)
    expect(angles[0]).toBeCloseTo(-0.2, 6)
    expect(angles[4]).toBeCloseTo(0.2, 6)
    expect(angles[2]).toBeCloseTo(0, 6)
    expect(pelletAngles(1, 0.4)).toEqual([0])
  })

  it('refills ammo but respects caps', () => {
    const tank = tankWithAmmo({})
    refillAmmo(tank)
    for (const id of WEAPON_ORDER) {
      if (id === 'cannon') continue
      expect(tank.ammo[id]).toBeLessThanOrEqual(ammoCap(id))
    }
    expect(tank.ammo.rocket).toBe(2)
    expect(tank.ammo.mg).toBe(50)
  })

  it('lets the ammo belt booster raise the reserve cap', () => {
    expect(ammoCap('rocket', 1.4)).toBe(8)
    const tank = tankWithAmmo({ rocket: 0 }, 1.4)
    refillAmmo(tank)
    expect(tank.ammo.rocket).toBe(2)
    tank.ammo.rocket = 8
    refillAmmo(tank)
    expect(tank.ammo.rocket).toBe(8)
  })
})
