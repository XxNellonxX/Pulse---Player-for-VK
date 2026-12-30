/**
 * Product entitlements live in one place so future paid scenes can be enabled
 * without rewriting feature components or adding a second access check.
 * This release intentionally grants every feature to every user for free.
 */
export const PULSE_FEATURES = {
  scene: 'pulse-scene',
  visualizer: 'live-visualizer',
  dial: 'pulse-dial',
  widget: 'focus-widget',
  miniWindow: 'focus-window',
} as const

export type PulseFeature = typeof PULSE_FEATURES[keyof typeof PULSE_FEATURES]
export type PulsePlan = { id: 'free-full' | 'free' | 'plus'; name: string; features: ReadonlySet<PulseFeature> }

const ALL_FEATURES = new Set<PulseFeature>(Object.values(PULSE_FEATURES))
export const CURRENT_PLAN: PulsePlan = { id: 'free-full', name: 'Free, всё открыто', features: ALL_FEATURES }

export function canUseFeature(feature: PulseFeature, plan: PulsePlan = CURRENT_PLAN): boolean {
  return plan.features.has(feature)
}

export function featureAccess(feature: PulseFeature, plan: PulsePlan = CURRENT_PLAN) {
  return { allowed: canUseFeature(feature, plan), opensPaywall: false, plan: plan.id } as const
}
