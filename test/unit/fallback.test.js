import test from 'node:test'
import assert from 'node:assert/strict'
import { HarnessError, LlmError } from '@deepseek-ai/dsh-llm'
import {
  REASON_EFFORT_UNSUPPORTED,
  REASON_NOT_AUTHORIZED,
  REASON_NOT_AUTHORIZED_SESSION,
  REASON_ROUTE_UNAVAILABLE,
  allowlistMessage,
  classifySelectedFailure,
  parentFallbackWarning,
  effortSuffix,
} from '../../lib/fallback.js'
import { KNOWN_ALLOWLIST_SUFFIXES } from '../helpers/contract.js'

const route = { provider: 'scripted', model: 'high-model' }
const base = allowlistMessage(route)

/**
 * Build the typed native rejection DSH `0.3.0` throws for an unauthorized route.
 * @param {string} message - rejection message.
 * @returns {Error & { code: string }} typed rejection fixture.
 */
function nativeRouteRejection(message) {
  const error = new Error(message)
  error.name = 'SubagentError'
  error.code = 'MODEL_ROUTE_NOT_ALLOWED'
  return error
}

test('classifies the typed native model-selection rejection of DSH 0.3.0', () => {
  assert.equal(
    classifySelectedFailure(
      nativeRouteRejection(
        'child LLM route "scripted/high-model" is not allowed by the current subagent model selection setting.',
      ),
      route,
    ),
    REASON_NOT_AUTHORIZED,
  )
})

test('classifies the legacy plain allowlist prefix in every known suffix form', () => {
  assert.equal(classifySelectedFailure(new Error(base), route), REASON_NOT_AUTHORIZED_SESSION)
  for (const suffix of KNOWN_ALLOWLIST_SUFFIXES) {
    assert.equal(classifySelectedFailure(new Error(base + suffix), route), REASON_NOT_AUTHORIZED_SESSION, suffix)
  }
  assert.equal(
    classifySelectedFailure(new Error(`${base}; a later DSH suffix`), route),
    REASON_NOT_AUTHORIZED_SESSION,
  )
  assert.equal(classifySelectedFailure(new Error(`${base} (a later delimiter)`), route), REASON_NOT_AUTHORIZED_SESSION)
})

test('still requires the exact selected provider/model in the prefix', () => {
  const cases = [
    new Error(allowlistMessage({ provider: 'other', model: 'high-model' })),
    new Error(allowlistMessage({ provider: 'scripted', model: 'other-model' })),
    new Error('child LLM route is not allowed for this Session'),
    new Error(`prefix ${base}`),
    new Error(base.toLowerCase()),
  ]
  for (const error of cases) assert.equal(classifySelectedFailure(error, route), undefined, error.message)
})

test('does not classify a HarnessError by message', () => {
  assert.equal(classifySelectedFailure(new HarnessError(base, 'SOMETHING'), route), undefined)
})

test('classifies only the approved typed LLM codes', () => {
  assert.equal(
    classifySelectedFailure(new LlmError('unsupported', 'UNSUPPORTED_REASONING_EFFORT'), route),
    REASON_EFFORT_UNSUPPORTED,
  )
  assert.equal(classifySelectedFailure(new LlmError('missing', 'NO_ADAPTER'), route), REASON_ROUTE_UNAVAILABLE)
  assert.equal(classifySelectedFailure(new LlmError('unknown', 'UNKNOWN_MODEL'), route), REASON_ROUTE_UNAVAILABLE)
  for (const code of ['AUTH', 'RATE_LIMIT', 'INVALID_CONFIG', 'ABORTED', 'UNKNOWN', 'INVALID_MODEL']) {
    assert.equal(classifySelectedFailure(new LlmError('x', code), route), undefined, code)
  }
})

test('does not duck-type an arbitrary error code', () => {
  const error = new Error('looks typed')
  error.code = 'UNSUPPORTED_REASONING_EFFORT'
  assert.equal(classifySelectedFailure(error, route), undefined)
})

test('requires both the SubagentError name and the route code', () => {
  const plainCode = new Error('child LLM route "scripted/high-model" is not allowed')
  plainCode.code = 'MODEL_ROUTE_NOT_ALLOWED'
  assert.equal(classifySelectedFailure(plainCode, route), undefined)

  const otherCode = new Error('settings are invalid')
  otherCode.name = 'SubagentError'
  otherCode.code = 'INVALID_MODEL_SELECTION_SETTINGS'
  assert.equal(classifySelectedFailure(otherCode, route), undefined)
})

test('renders the tier suffix and a named fallback warning', () => {
  assert.equal(effortSuffix('normal'), ' (effort: normal)')
  const warning = parentFallbackWarning('high', REASON_NOT_AUTHORIZED, 'reviewer')
  assert.equal(
    warning,
    'Warning: effort tier "high" could not be used because its route is not authorized by the current subagent model selection setting; subagent reviewer started on the parent route instead.',
  )
})

test('renders generic fallback wording when the child identity is unknown', () => {
  for (const identity of [undefined, '']) {
    const warning = parentFallbackWarning('normal', REASON_ROUTE_UNAVAILABLE, identity)
    assert.equal(
      warning,
      'Warning: effort tier "normal" could not be used because its provider or model is not currently available; the subagent started on the parent route instead.',
    )
  }
})
