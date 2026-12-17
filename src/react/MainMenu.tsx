import { CAMPAIGN } from '../data/campaign'
import type { Progress } from '../settings'

interface Props {
  progress: Progress
  canInstall: boolean
  onInstall: () => void
  onCampaign: () => void
  onSkirmish: () => void
  onVersus: () => void
  onOnline: () => void
  onCtf: () => void
  onStore: () => void
  onSettings: () => void
  onControls: () => void
}

interface Mode {
  name: string
  blurb: string
  meta: string
  action: () => void
  featured?: boolean
}

export function MainMenu({
  progress,
  canInstall,
  onInstall,
  onCampaign,
  onSkirmish,
  onVersus,
  onOnline,
  onCtf,
  onStore,
  onSettings,
  onControls,
}: Props) {
  const cleared = Math.min(progress.unlocked, CAMPAIGN.length)

  const modes: Mode[] = [
    {
      name: 'Campaign',
      blurb: 'Ten missions through the city, the desert and the ruins. Three bosses.',
      meta: `${cleared}/${CAMPAIGN.length}`,
      action: onCampaign,
      featured: true,
    },
    {
      name: 'Skirmish',
      blurb: 'Pick an arena and the number of bots. One fight, no story.',
      meta: '1 match',
      action: onSkirmish,
    },
    {
      name: 'Online duel',
      blurb: 'Host a room and share the code. 1v1, 1v1v1 or 1v1v1v1. No server.',
      meta: '2–4',
      action: onOnline,
    },
    {
      name: 'Local versus',
      blurb: 'Two players, one keyboard, last tank standing.',
      meta: '2',
      action: onVersus,
    },
    {
      name: 'Capture the flag',
      blurb: 'Blast a path through the fortress maze and carry their flag home.',
      meta: '1 flag',
      action: onCtf,
    },
  ]

  return (
    <div className="screen menu-screen">
      <div className="menu-top">
        <span className="brand">Tank War</span>
        <span className="menu-note">No account · installs offline</span>
      </div>

      <div className="menu-body">
        <section className="menu-lead">
          <p className="eyebrow">Top-down tank combat</p>
          <h1 className="display">
            Pick a
            <span>battlefield</span>
          </h1>
          <p className="blurb">
            Seven weapons, cover you can blow apart, and no server in the way. Play alone,
            share one keyboard, or duel a friend online.
          </p>

          <dl className="lead-stats">
            <div>
              <dt>Campaign</dt>
              <dd>
                {cleared} <em>/ {CAMPAIGN.length}</em>
              </dd>
            </div>
            <div>
              <dt>Coins</dt>
              <dd>{progress.coins}</dd>
            </div>
            <div>
              <dt>Best skirmish</dt>
              <dd>{progress.skirmishBest}</dd>
            </div>
          </dl>

          {canInstall && (
            <button className="btn btn-sm btn-ghost" onClick={onInstall}>
              Install app
            </button>
          )}
        </section>

        <nav className="modes" aria-label="Game modes">
          {modes.map((mode, index) => (
            <button
              key={mode.name}
              className={`mode-row${mode.featured ? ' featured' : ''}`}
              onClick={mode.action}
            >
              <span className="mode-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="mode-copy">
                <strong>{mode.name}</strong>
                <small>{mode.blurb}</small>
              </span>
              <span className="mode-meta">
                <em>{mode.meta}</em>
                <span className="mode-go" aria-hidden="true">
                  →
                </span>
              </span>
            </button>
          ))}

          <div className="mode-tools">
            <button className="tool-btn" onClick={onStore}>
              <strong>Store</strong>
              <small>{progress.coins} coins</small>
            </button>
            <button className="tool-btn" onClick={onSettings}>
              <strong>Settings</strong>
              <small>Audio · palette · keys</small>
            </button>
            <button className="tool-btn" onClick={onControls}>
              <strong>Controls</strong>
              <small>Keyboard · pad · touch</small>
            </button>
          </div>
        </nav>
      </div>

      <p className="menu-foot">WASD or arrows to drive · mouse aims · Esc pauses</p>
    </div>
  )
}
