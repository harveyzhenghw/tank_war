import { describe, expect, it } from 'vitest'
import {
  debugFromSearch,
  describeConditions,
  parseNetworkConditions,
  relayOnlyFromSearch,
} from '../src/net/simulate'

describe('network condition simulator', () => {
  it('returns null when no simulator parameters are present', () => {
    expect(parseNetworkConditions('')).toBeNull()
    expect(parseNetworkConditions('?room=ABCD')).toBeNull()
  })

  it('parses lag, jitter and loss', () => {
    expect(parseNetworkConditions('?lag=150&jitter=50&loss=5')).toEqual({
      lagMs: 150,
      jitterMs: 50,
      lossPercent: 5,
    })
  })

  it('clamps unreasonable values instead of accepting them', () => {
    expect(parseNetworkConditions('?lag=-40&jitter=99999&loss=250')).toEqual({
      lagMs: 0,
      jitterMs: 1000,
      lossPercent: 100,
    })
  })

  it('ignores non-numeric values', () => {
    expect(parseNetworkConditions('?lag=fast')).toBeNull()
    expect(parseNetworkConditions('?loss=abc&jitter=20')).toEqual({
      lagMs: 0,
      jitterMs: 20,
      lossPercent: 0,
    })
  })

  it('detects the relay and debug flags', () => {
    expect(relayOnlyFromSearch('?relay=1')).toBe(true)
    expect(relayOnlyFromSearch('?relay=0')).toBe(false)
    expect(relayOnlyFromSearch('')).toBe(false)

    expect(debugFromSearch('?debug=1')).toBe(true)
    expect(debugFromSearch('?debug')).toBe(true)
    expect(debugFromSearch('?debug=0')).toBe(false)
  })

  it('describes active conditions for the overlay', () => {
    expect(
      describeConditions({ lagMs: 120, jitterMs: 30, lossPercent: 2 }),
    ).toBe('120ms lag · ±30ms jitter · 2% loss')
    expect(describeConditions({ lagMs: 0, jitterMs: 0, lossPercent: 0 })).toBe(
      'simulator idle',
    )
  })
})
