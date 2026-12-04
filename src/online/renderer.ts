import type { Vec2 } from '../engine/math'
import type { PlayerId } from '../net/types'
import type { BulletState, MatchState, PlayerSlot, TankState } from '../sim/arena'
import { MAX_HP } from '../sim/arena'
import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  BULLET_RADIUS,
  TANK_RADIUS,
  WALLS,
  playerColor,
} from '../sim/map'

export interface RenderOptions {
  localId: PlayerId | null
  rtt: number | null
  shake?: number
  aim?: Vec2 | null
  waiting?: boolean
  waitingText?: string
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawArena(ctx: CanvasRenderingContext2D): void {
  const gradient = ctx.createLinearGradient(0, 0, ARENA_WIDTH, ARENA_HEIGHT)
  gradient.addColorStop(0, '#11170f')
  gradient.addColorStop(0.55, '#0d120c')
  gradient.addColorStop(1, '#090d08')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT)

  ctx.strokeStyle = 'rgba(99, 209, 180, 0.055)'
  ctx.lineWidth = 1
  for (let x = 40; x < ARENA_WIDTH; x += 40) {
    ctx.beginPath()
    ctx.moveTo(x + 0.5, 0)
    ctx.lineTo(x + 0.5, ARENA_HEIGHT)
    ctx.stroke()
  }
  for (let y = 40; y < ARENA_HEIGHT; y += 40) {
    ctx.beginPath()
    ctx.moveTo(0, y + 0.5)
    ctx.lineTo(ARENA_WIDTH, y + 0.5)
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(233, 185, 73, 0.12)'
  ctx.lineWidth = 2
  ctx.setLineDash([10, 12])
  ctx.beginPath()
  ctx.moveTo(ARENA_WIDTH / 2, 70)
  ctx.lineTo(ARENA_WIDTH / 2, ARENA_HEIGHT - 28)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.strokeStyle = 'rgba(99, 209, 180, 0.18)'
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, ARENA_WIDTH - 2, ARENA_HEIGHT - 2)
}

function drawWalls(ctx: CanvasRenderingContext2D): void {
  for (const wall of WALLS) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)'
    roundRect(ctx, wall.x + 5, wall.y + 7, wall.w, wall.h, 4)
    ctx.fill()

    const gradient = ctx.createLinearGradient(wall.x, wall.y, wall.x, wall.y + wall.h)
    gradient.addColorStop(0, '#3b4735')
    gradient.addColorStop(0.22, '#293326')
    gradient.addColorStop(1, '#171e15')
    ctx.fillStyle = gradient
    roundRect(ctx, wall.x, wall.y, wall.w, wall.h, 4)
    ctx.fill()

    ctx.strokeStyle = 'rgba(130, 151, 117, 0.35)'
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.fillStyle = 'rgba(233, 185, 73, 0.11)'
    ctx.fillRect(wall.x + 5, wall.y + 5, wall.w - 10, 2)
  }
}

function drawBullets(
  ctx: CanvasRenderingContext2D,
  bullets: BulletState[],
  colors: Record<PlayerId, string>,
): void {
  for (const bullet of bullets) {
    const color = colors[bullet.owner] ?? '#e9b949'
    const speed = Math.hypot(bullet.vx, bullet.vy) || 1
    const tx = bullet.x - (bullet.vx / speed) * 20
    const ty = bullet.y - (bullet.vy / speed) * 20
    const trail = ctx.createLinearGradient(tx, ty, bullet.x, bullet.y)
    trail.addColorStop(0, 'rgba(255, 255, 255, 0)')
    trail.addColorStop(1, color)
    ctx.strokeStyle = trail
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(tx, ty)
    ctx.lineTo(bullet.x, bullet.y)
    ctx.stroke()

    ctx.shadowColor = color
    ctx.shadowBlur = 14
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(bullet.x, bullet.y, BULLET_RADIUS, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
  }
}

function drawTank(
  ctx: CanvasRenderingContext2D,
  tank: TankState,
  color: string,
  label: string,
  local: boolean,
): void {
  if (!tank.alive) {
    ctx.save()
    ctx.globalAlpha = 0.4
    ctx.fillStyle = '#383b34'
    ctx.beginPath()
    ctx.arc(tank.x, tank.y, TANK_RADIUS, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  ctx.save()
  ctx.translate(tank.x, tank.y)

  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)'
  ctx.beginPath()
  ctx.ellipse(3, 5, TANK_RADIUS + 7, TANK_RADIUS + 2, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.rotate(tank.hullAngle)

  ctx.fillStyle = '#1a2118'
  roundRect(ctx, -22, -20, 44, 40, 5)
  ctx.fill()

  ctx.fillStyle = '#0c100b'
  roundRect(ctx, -21, -23, 42, 8, 3)
  ctx.fill()
  roundRect(ctx, -21, 15, 42, 8, 3)
  ctx.fill()

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
  ctx.lineWidth = 1
  for (let i = -16; i <= 16; i += 8) {
    ctx.beginPath()
    ctx.moveTo(i, -22)
    ctx.lineTo(i, -16)
    ctx.moveTo(i, 16)
    ctx.lineTo(i, 22)
    ctx.stroke()
  }

  const hull = ctx.createLinearGradient(-18, 0, 20, 0)
  hull.addColorStop(0, color)
  hull.addColorStop(1, '#344039')
  ctx.fillStyle = hull
  roundRect(ctx, -19, -14, 39, 28, 5)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)'
  ctx.stroke()

  ctx.fillStyle = '#10160f'
  ctx.beginPath()
  ctx.arc(0, 0, 10, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Turret is independent of the hull, so draw it in world space.
  ctx.save()
  ctx.translate(tank.x, tank.y)
  ctx.rotate(tank.turretAngle)

  ctx.fillStyle = '#0d120c'
  roundRect(ctx, 7, -4, 27, 8, 3)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)'
  ctx.stroke()

  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(0, 0, 10, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)'
  ctx.beginPath()
  ctx.arc(2, 1, 4, 0, Math.PI * 2)
  ctx.fill()

  if (tank.muzzle > 0) {
    ctx.fillStyle = '#ffe6a3'
    ctx.shadowColor = '#ffd35f'
    ctx.shadowBlur = 18
    ctx.beginPath()
    ctx.moveTo(33, 0)
    ctx.lineTo(48, -8)
    ctx.lineTo(45, 0)
    ctx.lineTo(48, 8)
    ctx.closePath()
    ctx.fill()
    ctx.shadowBlur = 0
  }
  ctx.restore()

  if (tank.hitFlash > 0) {
    ctx.save()
    ctx.globalAlpha = Math.min(0.7, tank.hitFlash * 4)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(tank.x, tank.y, TANK_RADIUS + 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const barW = 48
  const barX = tank.x - barW / 2
  const barY = tank.y - TANK_RADIUS - 22
  ctx.fillStyle = 'rgba(0, 0, 0, 0.68)'
  roundRect(ctx, barX - 2, barY - 2, barW + 4, 9, 3)
  ctx.fill()
  const fraction = Math.max(0, Math.min(1, tank.hp / MAX_HP))
  ctx.fillStyle =
    fraction > 0.5 ? '#5fd68a' : fraction > 0.25 ? '#e9b949' : '#e2574c'
  roundRect(ctx, barX, barY, Math.max(0.01, barW * fraction), 5, 2)
  ctx.fill()

  ctx.font = '600 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.fillStyle = local ? color : 'rgba(233, 237, 223, 0.78)'
  ctx.fillText(local ? `${label} · YOU` : label, tank.x, barY - 4)
}

function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  aim: Vec2 | null | undefined,
  color: string,
): void {
  if (!aim) return
  const x = Math.max(20, Math.min(ARENA_WIDTH - 20, aim.x))
  const y = Math.max(70, Math.min(ARENA_HEIGHT - 20, aim.y))
  ctx.save()
  ctx.strokeStyle = color
  ctx.globalAlpha = 0.8
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(x, y, 9, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x - 15, y)
  ctx.lineTo(x - 4, y)
  ctx.moveTo(x + 4, y)
  ctx.lineTo(x + 15, y)
  ctx.moveTo(x, y - 15)
  ctx.lineTo(x, y - 4)
  ctx.moveTo(x, y + 4)
  ctx.lineTo(x, y + 15)
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, 1.6, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function truncate(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let value = text
  while (value.length > 1) {
    value = value.slice(0, -1)
    if (ctx.measureText(`${value}…`).width <= maxWidth) break
  }
  return `${value}…`
}

function panel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  slot: PlayerSlot,
  local: boolean,
): void {
  const color = playerColor(slot.color)
  const hp = Math.max(0, Math.round(slot.tank.hp))

  ctx.fillStyle = 'rgba(8, 11, 7, 0.86)'
  roundRect(ctx, x, y, width, 34, 7)
  ctx.fill()
  ctx.strokeStyle = local ? `${color}cc` : `${color}55`
  ctx.lineWidth = local ? 1.5 : 1
  ctx.stroke()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx.fillStyle = color
  const label = local ? `${slot.name} · YOU` : slot.name
  ctx.fillText(truncate(ctx, label, width - 48), x + 9, y + 13)

  ctx.fillStyle = 'rgba(233, 237, 223, 0.7)'
  ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx.textAlign = 'right'
  ctx.fillText(`${slot.wins} W`, x + width - 9, y + 13)

  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)'
  roundRect(ctx, x + 9, y + 19, width - 18, 7, 3)
  ctx.fill()
  ctx.fillStyle = hp > 50 ? '#5fd68a' : hp > 25 ? '#e9b949' : '#e2574c'
  roundRect(
    ctx,
    x + 9,
    y + 19,
    Math.max(0.01, ((width - 18) * hp) / MAX_HP),
    7,
    3,
  )
  ctx.fill()

  ctx.fillStyle = 'rgba(233, 237, 223, 0.74)'
  ctx.font = '600 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx.textAlign = 'right'
  ctx.fillText(`${hp} HP`, x + width - 9, y + 32)
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  options: RenderOptions,
): void {
  ctx.fillStyle = 'rgba(5, 8, 5, 0.72)'
  ctx.fillRect(0, 0, ARENA_WIDTH, 58)

  const slots = state.order
    .map((id) => state.players[id])
    .filter((slot): slot is PlayerSlot => Boolean(slot))
  const count = Math.max(1, slots.length)
  const gap = 8
  const margin = 16
  const width = (ARENA_WIDTH - margin * 2 - gap * (count - 1)) / count
  slots.forEach((slot, index) => {
    panel(
      ctx,
      margin + index * (width + gap),
      8,
      width,
      slot,
      slot.id === options.localId,
    )
  })

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = 'rgba(233, 185, 73, 0.9)'
  ctx.font = '700 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  ctx.fillText('ONLINE · LAST TANK STANDING · FIRST TO 3', ARENA_WIDTH / 2, 54)
  ctx.fillStyle = 'rgba(233, 237, 223, 0.56)'
  ctx.textAlign = 'right'
  const rtt = options.rtt === null ? 'MEASURING' : `${Math.round(options.rtt)} MS`
  ctx.fillText(rtt, ARENA_WIDTH - 16, 54)
}

export function drawOnlineGame(
  canvas: HTMLCanvasElement,
  state: MatchState,
  options: RenderOptions,
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  if (canvas.width !== ARENA_WIDTH || canvas.height !== ARENA_HEIGHT) {
    canvas.width = ARENA_WIDTH
    canvas.height = ARENA_HEIGHT
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT)

  const shake = options.shake ?? 0
  ctx.save()
  if (shake > 0.2) {
    ctx.translate(
      (Math.random() - 0.5) * shake,
      (Math.random() - 0.5) * shake,
    )
  }
  drawArena(ctx)
  drawWalls(ctx)

  const colors: Record<PlayerId, string> = {}
  for (const id of state.order) {
    const slot = state.players[id]
    if (slot) colors[id] = playerColor(slot.color)
  }
  drawBullets(ctx, state.bullets, colors)

  for (const id of state.order) {
    const slot = state.players[id]
    if (!slot) continue
    drawTank(
      ctx,
      slot.tank,
      playerColor(slot.color),
      slot.name,
      id === options.localId,
    )
  }

  const local = options.localId ? state.players[options.localId] : null
  drawCrosshair(
    ctx,
    options.aim,
    local ? playerColor(local.color) : 'rgba(233, 237, 223, 0.8)',
  )
  ctx.restore()

  drawHud(ctx, state, options)

  if (state.phase === 'countdown') {
    const number = Math.max(1, Math.ceil(state.countdown))
    ctx.fillStyle = 'rgba(5, 8, 5, 0.3)'
    ctx.fillRect(0, 58, ARENA_WIDTH, ARENA_HEIGHT - 58)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(233, 185, 73, 0.95)'
    ctx.font = '800 78px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    ctx.fillText(String(number), ARENA_WIDTH / 2, ARENA_HEIGHT / 2)
    ctx.fillStyle = 'rgba(233, 237, 223, 0.74)'
    ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    ctx.fillText('GET READY', ARENA_WIDTH / 2, ARENA_HEIGHT / 2 + 64)
  }

  if (options.waiting) {
    ctx.fillStyle = 'rgba(5, 8, 5, 0.62)'
    ctx.fillRect(0, 58, ARENA_WIDTH, ARENA_HEIGHT - 58)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(233, 237, 223, 0.9)'
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
    ctx.fillText(
      options.waitingText ?? 'WAITING FOR PLAYERS…',
      ARENA_WIDTH / 2,
      ARENA_HEIGHT / 2,
    )
  }
}
