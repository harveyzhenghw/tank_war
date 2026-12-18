import { describe, expect, it } from 'vitest'
import { DIFFICULTY } from '../src/data/balance'
import { getMap } from '../src/data/maps'
import { EMPTY_CONTROLS } from '../src/engine/types'
import { updateProjectiles } from '../src/engine/systems/projectiles'
import { updateFiring } from '../src/engine/systems/weapons'
import { createWorld, resetTank, spawnBot, spawnPlayer } from '../src/engine/world'

function openWorld() {
  const world = createWorld(getMap('greenway'), {
    objective: 'deathmatch',
    difficulty: 'normal',
    seed: 7,
    waves: 1,
    captureSeconds: 20,
  })
  world.obstacles.length = 0
  world.grid.rebuild([])
  return world
}

describe('gameplay improvements', () => {
  it('steers a guided missile toward a moving target', () => {
    const world = openWorld()
    const player = spawnPlayer(world, 0, { x: 120, y: 300 })
    const bot = spawnBot(world, 'normal', { x: 520, y: 300 }, DIFFICULTY.normal, 0)

    player.weapon = 'guided'
    player.turretAngle = 0
    updateFiring(world, player, { ...EMPTY_CONTROLS, fire: true })

    const missile = world.projectiles[0]
    expect(missile.weapon).toBe('guided')
    expect(missile.homing).toBeDefined()
    const before = missile.vy

    bot.y = 420
    for (let i = 0; i < 30; i++) updateProjectiles(world, 1 / 60)

    expect(missile.homing?.targetId).toBe(bot.id)
    expect(missile.vy).toBeGreaterThan(before + 10)
  })

  it('revives with the weapon the tank died holding', () => {
    const world = openWorld()
    const tank = spawnPlayer(world, 0, { x: 100, y: 100 })

    tank.weapon = 'guided'
    tank.ammo.guided = 2
    resetTank(tank, { x: 200, y: 200 })
    expect(tank.weapon).toBe('guided')

    tank.ammo.guided = 0
    resetTank(tank, { x: 300, y: 300 })
    expect(tank.weapon).toBe('cannon')
  })
})
