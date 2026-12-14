/**
 * Closed classifier for failures that may be converted into one Parent
 * fallback, plus the model-facing text that reports the outcome.
 *
 * Only failures proven to occur before the captured native tool calls
 * `startActivation` are eligible:
 *
 * - the native typed model-selection rejection (`SubagentError` code
 *   `MODEL_ROUTE_NOT_ALLOWED`) for the selected route;
 * - the reviewed adapters' unsupported-reasoning-effort, unregistered-provider,
 *   and unknown-model validation codes.
 *
 * Everything else is rethrown unchanged. The classifier never matches on
 * message text, and cancellation always wins.
 *
 * @module dsh-submodelrouter/fallback
 */
import { LlmError } from '@deepseek-ai/dsh-llm'
import { SubagentError } from '@deepseek-ai/dsh-subagent'

/** Why the selected tier was not used. */
export const REASON_NOT_CONFIGURED = 'the selected tier is not configured'
export const REASON_NOT_AUTHORIZED = 'its route is not authorized by the current subagent model selection setting'
export const REASON_EFFORT_UNSUPPORTED = 'its reasoning effort is not supported by the model'
export const REASON_ROUTE_UNAVAILABLE = 'its provider or model is not currently available'

/** Typed provider/effort validation codes eligible for one Parent fallback. */
const FALLBACK_CODES = new Map([
  ['UNSUPPORTED_REASONING_EFFORT', REASON_EFFORT_UNSUPPORTED],
  ['NO_ADAPTER', REASON_ROUTE_UNAVAILABLE],
  ['UNKNOWN_MODEL', REASON_ROUTE_UNAVAILABLE],
])

/**
 * Classify one selected-route failure.
 *
 * @param {unknown} error - value thrown by the captured native execution.
 * @returns {string | undefined} a fallback reason, or undefined to rethrow.
 */
export function classifySelectedFailure(error) {
  if (error instanceof LlmError) {
    const reason = FALLBACK_CODES.get(error.code)
    if (reason !== undefined) return reason
  }
  if (error instanceof SubagentError && error.code === 'MODEL_ROUTE_NOT_ALLOWED') return REASON_NOT_AUTHORIZED
  return undefined
}

/**
 * Model-facing suffix appended to a successful explicit-effort result.
 * @param {'normal' | 'high' | 'inherit'} effort - selected effort value or explicit inherit.
 * @returns {string} rendered suffix.
 */
export function effortSuffix(effort) {
  return ` (effort: ${effort})`
}

/**
 * Model-facing warning appended to a successful Parent-fallback result.
 * @param {'normal' | 'high'} tier - selected tier.
 * @param {string} reason - why the tier was not used.
 * @param {string | undefined} childIdentity - native child identity, when the
 *   native output exposes a recognized field and a value.
 * @param {boolean} [hasDefaultRoute] - whether the native Default route replaces
 *   parent inheritance for this call.
 * @returns {string} rendered warning.
 */
export function parentFallbackWarning(tier, reason, childIdentity, hasDefaultRoute = false) {
  // Name the child when the native identity field is recognized; an unknown
  // identity still uses the generic wording, so the warning never invents one.
  // This matches ADR-0001's "degrade the child identity" policy.
  const subject =
    typeof childIdentity === 'string' && childIdentity.length > 0
      ? `subagent ${childIdentity}`
      : 'the subagent'
  const routeLabel = hasDefaultRoute ? 'the native Default route' : 'the parent route'
  return (
    `Warning: effort tier "${tier}" could not be used because ${reason}; ` +
    `${subject} started on ${routeLabel} instead.`
  )
}
