# Testing Tank War online multiplayer

This file is the manual acceptance checklist for the PeerJS netcode. It records what was
actually verified and what still needs a real device or network. Do not mark a box because
the code "should" work; run the step.

## Automated gate

Run from the repository root before shipping:

```bash
npm run typecheck
npm test -- --run
npm run build
npm run lint
```

Last recorded run: typecheck clean, **214 tests passed**, build clean, lint 0 errors,
0 warnings (the existing >500 kB bundle-size notice remains).

Automated coverage relevant to online play:

- `tests/net-room.test.ts` — handshake, roster, 30 s slot retention, reconnect, duplicate
  link replacement, four-player cap, host migration takeover.
- `tests/net-simulate.test.ts` — `?lag` / `?jitter` / `?loss` parsing and clamping,
  `?relay`, `?debug`.
- `tests/online-sim.test.ts` — 2–4 player arena simulation, compact snapshot round-trip,
  free-for-all/team/elimination rules, match settings validation, input session recovery,
  and view smoothing.
- `tests/gameplay-improvements.test.ts` — guided missile homing and revive weapon memory.
- `tests/interpolation.test.ts` — snapshot buffering, interpolation and extrapolation caps.

## Setup

1. `npm run dev` and open `http://localhost:5173` in two browser windows.
2. Fill `.env` with TURN credentials (see `.env.example`) when testing outside a LAN.
3. For host migration, set `VITE_HOST_MIGRATION=true` and rebuild or restart the dev server.
4. On phones, use the deployed HTTPS build; PeerJS and WebRTC require a secure context.

## Phase 1 — connection and fallback

- [ ] Host creates a room; a 4-character code appears using only unambiguous characters
      (no `0`, `O`, `1`, `I`).
- [ ] Second window joins with the code.
- [ ] Invite link `?room=XXXX` opens the join flow and enters the room automatically.
- [ ] Blocking the PeerJS Cloud host (dev tools offline, firewall, or hosts file) falls
      through to the configured self-hosted PeerServer instead of hanging forever.
- [ ] A peer that cannot answer fails within about 10 seconds with a readable message, not
      an endless spinner.
- [ ] Bad code shows "Enter a valid 4-character room code."
- [ ] `?relay=1` with TURN configured connects; without TURN it fails and says so.

## Phase 2 — drop and rejoin

- [ ] Close one client tab mid-match. The host shows that player as reconnecting and keeps
      their slot for 30 seconds.
- [ ] Reopen the same browser profile within 30 seconds; the player rejoins with the same
      name and wins total.
- [ ] Stay away longer than 30 seconds; the slot is removed and the roster shrinks.
- [ ] Disable Wi-Fi for 6–8 seconds, then re-enable it. The client reconnects on its own
      (retry every ~2 seconds) and the match continues.
- [ ] Reload the guest tab mid-match, then drive immediately. The tank responds without
      restarting the room; the host accepts the guest's fresh input session.
- [ ] If the host stops acknowledging guest inputs, the guest shows **Controls
      reconnecting…** rather than a normal-looking game with a frozen tank.
- [ ] Open the same player ID in two tabs. The newer link replaces the older one; the room
      does not accumulate ghosts.
- [ ] A fifth player is rejected with "That room is full."

## Phase 3 — netcode smoothness

- [ ] In the lobby, the host can switch mode, arena and target/round count; guests see the
      chosen rules when the match starts.
- [ ] Team deathmatch splits players into A/B and the HUD shows both team kill totals.
- [ ] Elimination rounds award one win to the last tank standing and reset after the break.
- [ ] Local movement feels immediate; remote tanks move smoothly rather than teleporting.
- [ ] Open `?debug=1` and confirm outbound/inbound bytes per second are stable, not zero.
      On the guest, `session`, `sent` and `ack` advance together; on the host, each peer's
      `seq` advances and input age stays low.
- [ ] On `?lag=150&jitter=50`, the local tank still responds immediately, remote tanks lag
      smoothly, and hits resolve on the host.
- [ ] On `?loss=5`, occasional messages drop without freezing the match.
- [ ] With a snapshot gap of ~250 ms, remote tanks keep moving briefly and then stop rather
      than drifting forever.

Known limit: PeerJS 1.5.5 only offers a reliable ordered data channel. There is no true
unreliable channel, so this build does not claim head-of-line-loss behaviour that the
transport cannot provide.

## Phase 4 — mobile lifecycle

- [ ] Start a match on a phone; the screen does not dim while playing (Screen Wake Lock).
      iOS Safari does not support Wake Lock — confirm the match still works without it.
- [ ] Background the host app. Clients show **Match Paused** instead of dead-reckoning.
- [ ] Return to the host app. The pause clears and play resumes.
- [ ] Background a client, return, and confirm it catches up or reconnects.
- [ ] Toggle airplane mode. The offline banner appears and the room keeps retrying.
- [ ] Confirm the service worker does not cache `/peerjs` or answer signaling/ICE requests
      with the app shell.

## Phase 5 — host migration (`VITE_HOST_MIGRATION=true`)

- [ ] With three players, close the host tab.
- [ ] After the 5-second takeover window, exactly one client becomes host; the others show
      **Switching Host…** and reconnect to it.
- [ ] The new host keeps the same room code, so no one needs to re-enter it.
- [ ] The match restarts from the lobby, and the previous host can rejoin as a normal client.
- [ ] `?debug=1` shows a higher epoch after the takeover.
- [ ] With migration disabled, closing the host ends the match cleanly instead of hanging.

Rollback limit: the room layer migrates authority and roster, but the game only exchanges
snapshots, not full simulation history. The new host cannot rewind or reconstruct the
in-progress round, so the UI restarts the match. This is deliberate and visible, not a
silent state loss.

## Phase 6 — diagnostics

- [ ] `?debug=1` opens the overlay; the × closes it.
- [ ] Three-finger tap toggles the overlay on a touch device.
- [ ] Overlay reports role, phase, epoch, host/me IDs, peers, RTT, bytes/s, totals, dropped
      messages, connection type, simulator, ICE mode, and input session/seq/ack rows.
- [ ] `?lag=150&jitter=50&loss=5` visibly degrades gameplay traffic; RTT itself is measured
      by reliable heartbeats and may stay low while gameplay lags. That is expected.
- [ ] `?relay=1` with TURN configured connects through the relay only.

## Phase 7 — weapons and ammo

- [ ] The Store sells all six unlockable weapons; buying the Guided Missile deducts 360
      coins and it appears in the campaign/skirmish loadout.
- [ ] Pressing `1`–`9` and `0` selects cannon through Pulse Laser; `Tab` cycles all ten.
- [ ] Heavy firing empties a limited weapon in a fight; ammo crates top it up without
      exceeding its cap.
- [ ] Equipping Ammo Belt raises both the starting reserve and the crate cap.
- [ ] Dying with a different weapon and reviving keeps that weapon. If its reserve is empty,
      the tank revives with the cannon instead.
- [ ] A Guided Missile visibly turns toward a moving enemy and detonates with splash damage.

## Results log

| Date | Build | Scenario | Result |
| ---- | ----- | -------- | ------ |
| — | automated | `npm run typecheck`, `npm test -- --run`, `npm run build`, `npm run lint` | pass |
| — | manual | Two-window 2–4 player match, drop/rejoin, migration, mobile lifecycle | **not yet run here** |

Add a row for every manual run: device, browser, network, what you did, and what happened.
A blank manual section means the behaviour has not been verified on real hardware yet.
