import test from 'node:test'
import assert from 'node:assert/strict'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import {
  REASON_EFFORT_UNSUPPORTED,
  REASON_NOT_AUTHORIZED,
  REASON_ROUTE_UNAVAILABLE,
  classifySelectedFailure,
  parentFallbackWarning,
  effortSuffix,
} from '../../lib/fallback.js'

test('classifies the typed native model-selection rejection of DSH 0.3.0', () => {
  assert.equal(
    classifySelectedFailure(
      new SubagentError(
        'child LLM route "scripted/high-model" is not allowed by the current subagent model selection setting.',
        'MODEL_ROUTE_NOT_ALLOWED',
      ),
    ),
    REASON_NOT_AUTHORIZED,
  )
})

test('classifies only the approved typed LLM codes', () => {
  assert.equal(
    classifySelectedFailure(new LlmError('unsupported', 'UNSUPPORTED_REASONING_EFFORT')),
    REASON_EFFORT_UNSUPPORTED,
  )
  assert.equal(classifySelectedFailure(new LlmError('missing', 'NO_ADAPTER')), REASON_ROUTE_UNAVAILABLE)
  assert.equal(classifySelectedFailure(new LlmError('unknown', 'UNKNOWN_MODEL')), REASON_ROUTE_UNAVAILABLE)
  for (const code of ['AUTH', 'RATE_LIMIT', 'INVALID_CONFIG', 'ABORTED', 'UNKNOWN', 'INVALID_MODEL']) {
    assert.equal(classifySelectedFailure(new LlmError('x', code)), undefined, code)
  }
})

test('does not duck-type an arbitrary error code', () => {
  const error = new Error('looks typed')
  error.code = 'UNSUPPORTED_REASONING_EFFORT'
  assert.equal(classifySelectedFailure(error), undefined)
})

test('requires both the SubagentError class and the route code', () => {
  const plainCode = new Error('child LLM route "scripted/high-model" is not allowed')
  plainCode.code = 'MODEL_ROUTE_NOT_ALLOWED'
  assert.equal(classifySelectedFailure(plainCode), undefined)

  const otherCode = new SubagentError('settings are invalid', 'INVALID_MODEL_SELECTION_SETTINGS')
  assert.equal(classifySelectedFailure(otherCode), undefined)
})

test('renders the tier suffix and a named fallback warning', () => {
  assert.equal(effortSuffix('normal'), ' (effort: normal)')
  const warning = parentFallbackWarning('high', REASON_NOT_AUTHORIZED, 'reviewer')
  assert.equal(
    warning,
    'Warning: effort tier "high" could not be used because its route is not authorized by the current subagent model selection setting; subagent reviewer started on the parent route instead.',
  )
})

test('names the native default route when it replaces parent inheritance', () => {
  const warning = parentFallbackWarning(
    'high',
    REASON_NOT_AUTHORIZED,
    'reviewer',
    'the native default route',
  )
  assert.equal(
    warning,
    'Warning: effort tier "high" could not be used because its route is not authorized by the current subagent model selection setting; subagent reviewer started on the native default route instead.',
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
