/**
 * Closed classifier for failures that may be converted into one Parent
 * fallback, plus the model-facing text that reports the outcome.
 *
 * Only failures proven to occur before the captured native tool calls
 * `startActivation` are eligible:
 *
 * - the native Session-allowlist rejection for the exact selected route, in
 *   both the recorded-policy and no-recorded-policy forms;
 * - the reviewed adapters' unsupported-reasoning-effort, unregistered-provider,
 *   and unknown-model validation codes.
 *
 * Everything else is rethrown unchanged. Text is never used as a general
 * fallback signal, and cancellation always wins.
 *
 * @module dsh-submodelrouter/fallback
 */
import { LlmError } from '@deepseek-ai/dsh-llm'

/** Why the selected tier was not used. */
export const REASON_NOT_CONFIGURED = 'the selected tier is not configured'
export const REASON_NOT_AUTHORIZED = 'its route is not authorized by the current subagent model selection setting'
export const REASON_NOT_AUTHORIZED_SESSION = 'its route is not authorized for this Session'
export const REASON_EFFORT_UNSUPPORTED = 'its reasoning effort is not supported by the model'
export const REASON_ROUTE_UNAVAILABLE = 'its provider or model is not currently available'

/**
 * Native allowlist rejection text for one exact route.
 * @param {{ provider: string, model: string }} route - selected route.
 * @returns {string} stable message prefix.
 */
export function allowlistMessage(route) {
  return `child LLM route "${route.provider}/${route.model}" is not allowed for this Session`
}

/** Typed provider/effort validation codes eligible for one Parent fallback. */
const FALLBACK_CODES = new Map([
  ['UNSUPPORTED_REASONING_EFFORT', REASON_EFFORT_UNSUPPORTED],
  ['NO_ADAPTER', REASON_ROUTE_UNAVAILABLE],
  ['UNKNOWN_MODEL', REASON_ROUTE_UNAVAILABLE],
])

/**
 * Whether a value is the native model-selection rejection `SubagentError`.
 * DSH 0.3.0 moved the allowlist check from a plain `Error` with a message
 * prefix to this typed error, so the class is recognized by name and code
 * instead of importing a symbol that older releases do not export.
 * @param {unknown} error - caught value.
 * @returns {error is Error & { code: 'MODEL_ROUTE_NOT_ALLOWED' }} whether the value is that rejection.
 */
function isModelRouteNotAllowed(error) {
  return (
    error instanceof Error &&
    error.name === 'SubagentError' &&
    /** @type {{ code?: unknown }} */ (error).code === 'MODEL_ROUTE_NOT_ALLOWED'
  )
}

/**
 * Whether a value is the exact plain `Error` the native allowlist check builds.
 * A `HarnessError` (or any subclass) must never match by message.
 * @param {unknown} error - caught value.
 * @returns {error is Error} whether the value has the intrinsic Error prototype.
 */
function isPlainError(error) {
  return error instanceof Error && Object.getPrototypeOf(error) === Error.prototype
}

/**
 * Classify one selected-route failure.
 *
 * @param {unknown} error - value thrown by the captured native execution.
 * @param {{ provider: string, model: string }} route - route the selected call used.
 * @returns {string | undefined} a fallback reason, or undefined to rethrow.
 */
export function classifySelectedFailure(error, route) {
  if (error instanceof LlmError) {
    const reason = FALLBACK_CODES.get(error.code)
    if (reason !== undefined) return reason
  }
  if (isModelRouteNotAllowed(error)) return REASON_NOT_AUTHORIZED
  if (isPlainError(error)) {
    const prefix = allowlistMessage(route)
    // The exact route prefix is the stable contract. Native appends a
    // no-policy suffix and may reword it or its delimiter between releases.
    if (error.message.startsWith(prefix)) return REASON_NOT_AUTHORIZED_SESSION
  }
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
 * @returns {string} rendered warning.
 */
export function parentFallbackWarning(tier, reason, childIdentity) {
  // Name the child when the native identity field is recognized; an unknown
  // identity still uses the generic wording, so the warning never invents one.
  // This matches ADR-0001's "degrade the child identity" policy.
  const subject =
    typeof childIdentity === 'string' && childIdentity.length > 0
      ? `subagent ${childIdentity}`
      : 'the subagent'
  return (
    `Warning: effort tier "${tier}" could not be used because ${reason}; ` +
    `${subject} started on the parent route instead.`
  )
}
