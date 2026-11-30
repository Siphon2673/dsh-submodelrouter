/**
 * Plugin configuration: two optional exact effort tiers plus the live
 * parent-route inheritance switch.
 *
 * Every field is volatile, so a saved mapping or switch applies to the next
 * delegation without remounting the Host plugin. Values are read through the
 * Cordis volatile reference (`config.normal.get()`), so the same plugin
 * instance always observes the live value.
 *
 * @module dsh-submodelrouter/config
 */
import z from '@deepseek-ai/schemastery'

/**
 * One optional tier object. `default(undefined)` keeps the whole tier optional
 * while requiring both route halves whenever the object is present; a partial
 * route fails candidate validation at the configuration boundary.
 * @returns Schemastery schema for one tier.
 */
function tierSchema() {
  return z
    .object({
      provider: z.string().min(1).required(),
      model: z.string().min(1).required(),
      reasoningEffort: z.string().min(1),
    })
    .default(undefined)
    .volatile()
}

/** Live plugin configuration. */
export const Config = z.object({
  allowInheritance: z.boolean().default(true).volatile(),
  normal: tierSchema(),
  high: tierSchema(),
})

/**
 * Unwrap a volatile reference or a plain value.
 * @param {unknown} holder - volatile reference, plain value, or undefined.
 * @returns {unknown} current value.
 */
function unwrap(holder) {
  if (
    holder !== null &&
    typeof holder === 'object' &&
    typeof (/** @type {{get?: unknown}} */ (holder).get) === 'function'
  ) {
    return /** @type {{get: () => unknown}} */ (holder).get()
  }
  return holder
}

/**
 * Resolve the effective `allowInheritance` value. A missing key, or a
 * configuration without the key at all, means inheritance is allowed.
 * @param {Record<string, unknown> | undefined} config - plugin configuration.
 * @returns {boolean} whether `inherit` is accepted.
 */
export function readAllowInheritance(config) {
  return unwrap(config?.allowInheritance) !== false
}

/**
 * Resolve one tier's live route.
 * @param {Record<string, unknown> | undefined} config - plugin configuration.
 * @param {'normal' | 'high'} tier - tier to read.
 * @returns {{ provider: string, model: string, reasoningEffort?: string } | undefined} route.
 */
export function readTier(config, tier) {
  const value = unwrap(config?.[tier])
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { provider, model, reasoningEffort } = /** @type {Record<string, unknown>} */ (value)
  if (typeof provider !== 'string' || provider.length === 0) return undefined
  if (typeof model !== 'string' || model.length === 0) return undefined
  if (reasoningEffort !== undefined && (typeof reasoningEffort !== 'string' || reasoningEffort.length === 0)) {
    return undefined
  }
  /** @type {{ provider: string, model: string, reasoningEffort?: string }} */
  const route = { provider, model }
  if (typeof reasoningEffort === 'string') route.reasoningEffort = reasoningEffort
  return route
}

/**
 * Describe one tier for discovery output.
 * @param {Record<string, unknown> | undefined} config - plugin configuration.
 * @param {'normal' | 'high'} tier - tier to describe.
 * @returns {'configured' | 'not configured'} status.
 */
export function tierStatus(config, tier) {
  return readTier(config, tier) === undefined ? 'not configured' : 'configured'
}
