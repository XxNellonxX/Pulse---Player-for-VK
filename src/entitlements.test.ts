import { describe, expect, it } from 'vitest'
import { CURRENT_PLAN, PULSE_FEATURES, canUseFeature, featureAccess, type PulsePlan } from './entitlements'

describe('Pulse feature access', () => {
  it('keeps every immersion feature open in the free release', () => {
    for (const feature of Object.values(PULSE_FEATURES)) {
      expect(canUseFeature(feature)).toBe(true)
      expect(featureAccess(feature).opensPaywall).toBe(false)
    }
    expect(CURRENT_PLAN.id).toBe('free-full')
  })

  it('lets a future plan close a feature without changing player components', () => {
    const later: PulsePlan = { id: 'free', name: 'Free', features: new Set() }
    expect(canUseFeature(PULSE_FEATURES.widget, later)).toBe(false)
    expect(featureAccess(PULSE_FEATURES.widget, later)).toEqual({ allowed: false, opensPaywall: false, plan: 'free' })
  })
})
