interface Props {
  onBack: () => void
}

export function ControlsScreen({ onBack }: Props) {
  return (
    <div className="screen">
      <div className="topbar">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>
          ← Menu
        </button>
        <h2>Controls</h2>
      </div>

      <div className="two-col">
        <div className="panel">
          <div className="panel-title">Desktop · Player 1</div>
          <table className="control-table">
            <tbody>
              <tr>
                <td>Drive</td>
                <td>
                  <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> — assisted mode steers
                  toward the direction you press and reverses when you pull back; classic tank
                  mode uses <kbd>W</kbd>/<kbd>S</kbd> throttle and <kbd>A</kbd>/<kbd>D</kbd>{' '}
                  turn. Switch in Settings.
                </td>
              </tr>
              <tr>
                <td>Aim</td>
                <td>Mouse — turret is independent of the hull</td>
              </tr>
              <tr>
                <td>Manual turret</td>
                <td>
                  <kbd>Q</kbd> / <kbd>E</kbd>
                </td>
              </tr>
              <tr>
                <td>Fire</td>
                <td>
                  <kbd>Left mouse</kbd> or <kbd>Space</kbd>
                </td>
              </tr>
              <tr>
                <td>Overdrive</td>
                <td>
                  <kbd>Right mouse</kbd> or <kbd>Left Shift</kbd> — 1.5s speed burst
                </td>
              </tr>
              <tr>
                <td>Weapons</td>
                <td>
                  <kbd>1</kbd> cannon · <kbd>2</kbd> MG · <kbd>3</kbd> rocket · <kbd>4</kbd>{' '}
                  scatter · <kbd>5</kbd> rail · <kbd>6</kbd> plasma · <kbd>7</kbd> flamer ·{' '}
                  <kbd>8</kbd> guided · <kbd>9</kbd> mortar · <kbd>0</kbd> laser
                </td>
              </tr>
              <tr>
                <td>Cycle</td>
                <td>
                  <kbd>Tab</kbd>
                </td>
              </tr>
              <tr>
                <td>Pause</td>
                <td>
                  <kbd>Esc</kbd> or <kbd>P</kbd>
                </td>
              </tr>
            </tbody>
          </table>

          <div className="panel-title" style={{ marginTop: 20 }}>
            Desktop · Player 2 (local multiplayer)
          </div>
          <table className="control-table">
            <tbody>
              <tr>
                <td>Drive</td>
                <td>
                  <kbd>↑</kbd> <kbd>←</kbd> <kbd>↓</kbd> <kbd>→</kbd>
                </td>
              </tr>
              <tr>
                <td>Turret</td>
                <td>
                  <kbd>,</kbd> / <kbd>.</kbd>
                </td>
              </tr>
              <tr>
                <td>Fire</td>
                <td>
                  <kbd>/</kbd> or <kbd>Num 0</kbd>
                </td>
              </tr>
              <tr>
                <td>Overdrive</td>
                <td>
                  <kbd>Right Shift</kbd>
                </td>
              </tr>
              <tr>
                <td>Cycle</td>
                <td>
                  <kbd>M</kbd>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel">
            <div className="panel-title">Gamepad</div>
            <table className="control-table">
              <tbody>
                <tr>
                  <td>Drive</td>
                  <td>Left stick or D-pad</td>
                </tr>
                <tr>
                  <td>Aim</td>
                  <td>Right stick</td>
                </tr>
                <tr>
                  <td>Fire</td>
                  <td>A / right trigger</td>
                </tr>
                <tr>
                  <td>Overdrive</td>
                  <td>B</td>
                </tr>
                <tr>
                  <td>Weapons</td>
                  <td>Bumpers cycle · X cannon · Y machine gun</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="panel">
            <div className="panel-title">Touch</div>
            <table className="control-table">
              <tbody>
                <tr>
                  <td>Left stick</td>
                  <td>Drive the hull</td>
                </tr>
                <tr>
                  <td>Right stick</td>
                  <td>Aim the turret and fire while held</td>
                </tr>
                <tr>
                  <td>BOOST</td>
                  <td>Overdrive speed burst</td>
                </tr>
                <tr>
                  <td>SWAP</td>
                  <td>Cycle weapon</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="panel">
            <div className="panel-title">Field manual</div>
            <p style={{ color: 'var(--muted)', fontSize: 12.5, lineHeight: 1.65 }}>
              Crates break — walls and rocks do not. Rockets and plasma splash, scatter shreds
              up close, the machine gun chews through armour at range, and the store-bought
              railgun pierces a line of tanks. Pickups restore health, ammo, armour, damage,
              speed or a temporary shield. Holding a capture zone is contested while an enemy
              is inside it.
            </p>
            <p style={{ color: 'var(--muted)', fontSize: 12.5, lineHeight: 1.65, marginTop: 10 }}>
              In Capture the Flag, drive over the enemy flag to take it and return to your own
              flag to score. Carriers move slower and drop the flag when destroyed. Bosses
              enrage below half health, so finish them quickly.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}