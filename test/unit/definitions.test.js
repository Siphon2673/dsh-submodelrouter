import test from 'node:test'
import assert from 'node:assert/strict'
import { LlmError } from '@deepseek-ai/dsh-llm'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import {
  childIdentityDiagnostic,
  childIdentityField,
  createDiscoveryDefinition,
  createMaskDefinition,
  descriptionSuffix,
  DISCOVERY_DESCRIPTION,
  discoveryText,
  isNativeSubagentDefinition,
  KNOWN_CHILD_IDENTITY_FIELDS,
  maskDescription,
  maskParameters,
  mentionsRemovedRouteField,
  missingEffortViolation,
  nativeArguments,
  nativeContractProblems,
  nativeShape,
  outputPropertyNames,
  pluginDescription,
  promptSectionText,
} from '../../lib/definitions.js'
import { ROUTE_FIELDS } from '../helpers/contract.js'

/** The mask's default-route reader when the Host has no native default route. */
const noDefaultRoute = () => false

/** Copy captured from DSH `0.2.2-rc.1`. */
const RC1_DESCRIPTION =
  "Delegate a self-contained task to a subagent. The subagent returns its result, not its intermediate steps. This tool starts an independently managed subagent and immediately returns its id. The runtime notifies you when it finishes. The child reports results with `send_message`; use `send_message` to steer it while running or continue its conversation after it finishes. Supply `provider` and `model` together. Omitted values use child defaults, falling back to compatible parent values. When the effective route changes, an omitted `reasoning_effort` uses the model's default."

/** Copy captured from DSH `0.2.2-rc.5`. */
const RC5_DESCRIPTION =
  "Delegate a self-contained task to a subagent (a separate agent that works in its own context) to offload focused, independent work — research, a scoped implementation, an analysis — so it does not consume this conversation's context. The subagent returns its result, not its intermediate steps. This tool starts an independently managed subagent and immediately returns its name. If you are still online when it finishes, the runtime automatically delivers its completion notice. The notice includes the final answer unless the child sent you a message just before finishing. Use `send_message` to steer it while running or continue its conversation after it finishes. Omit `provider`, `model`, and `reasoning_effort` to use child defaults, falling back to compatible parent values. Changing the route can prevent provider-side reuse of the inherited conversation prefix."

/** Exact ON-mode description suffix. */
const ON_SUFFIX =
  "`effort` is required and selects how much capability to spend on this delegation: `normal` for routine, checkable, or cheap-to-redo work; `high` for work whose result is directly trusted or whose errors are expensive; `inherit` starts the child from the parent route unless the Host configures a default child route, only when the child must work at your capability."

/** Exact OFF-mode description suffix. */
const OFF_SUFFIX =
  "`effort` is required and selects how much capability to spend on this delegation: `normal` for routine, checkable, or cheap-to-redo work; `high` for work whose result is directly trusted or whose errors are expensive."

/**
 * Build one reviewed native `subagent` definition fixture.
 *
 * @param {object} [options] - fixture overrides.
 * @param {'name' | 'subagentId' | 'childRef'} [options.identity] - output identity field.
 * @param {string} [options.childIdentity] - child identity value.
 * @param {string} [options.description] - native description.
 * @param {boolean} [options.rc5Parameters] - include the rc.2+ `name` parameter.
 * @param {any} [options.parameters] - complete parameter schema override.
 * @param {any} [options.output] - complete output override.
 * @returns {{ definition: any, calls: any[] }} fixture and execution log.
 */
function nativeDefinition(options = {}) {
  const calls = []
  const identity = options.identity ?? 'subagentId'
  const childIdentity = options.childIdentity ?? (identity === 'name' ? 'reviewer' : 'child-1')
  const definition = {
    name: 'subagent',
    description: options.description ?? RC1_DESCRIPTION,
    parameters:
      options.parameters ?? {
        type: 'object',
        properties: {
          cwd: { type: 'string' },
          description: { type: 'string' },
          ...(options.rc5Parameters === true ? { name: { type: 'string' } } : {}),
          prompt: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          reasoning_effort: { type: 'string' },
        },
        required: ['description', 'prompt'],
      },
    output:
      options.output ?? {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', const: 'activation' },
            [identity]: { type: 'string' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: `started subagent ${value[identity]}` }],
      },
    async execute(args) {
      calls.push(args)
      return { kind: 'activation', [identity]: childIdentity }
    },
  }
  return { definition, calls }
}

/** One execution record. */
function execution(signal = new AbortController().signal) {
  return { token: Symbol('token'), signal }
}

/** Text content of one finalizeContent result. */
function rendered(content) {
  return content.map((block) => block.text).join('')
}

test('mask parameters drop raw routes and add required effort in both modes', () => {
  const { definition } = nativeDefinition({ rc5Parameters: true })
  const on = maskParameters(definition.parameters, true)
  assert.deepEqual(Object.keys(on.properties), ['cwd', 'description', 'name', 'prompt', 'effort'])
  assert.deepEqual(on.properties.effort.enum, ['normal', 'high', 'inherit'])
  assert.equal(on.properties.effort.description, effortParameterDescription(true))
  assert.deepEqual(on.required, ['description', 'prompt', 'effort'])

  const off = maskParameters(definition.parameters, false)
  assert.deepEqual(off.properties.effort.enum, ['normal', 'high'])
  assert.equal(off.properties.effort.description, effortParameterDescription(false))
  assert.deepEqual(off.required, ['description', 'prompt', 'effort'])

  assert.deepEqual(Object.keys(definition.parameters.properties), [
    'cwd',
    'description',
    'name',
    'prompt',
    'provider',
    'model',
    'reasoning_effort',
  ])
  assert.deepEqual(definition.parameters.required, ['description', 'prompt'])
})

/** The exact `effort` parameter descriptions for one mode. */
function effortParameterDescription(allowInheritance) {
  return allowInheritance
    ? "Required. `normal` for routine, checkable, or cheap-to-redo work; `high` for work whose result is directly trusted or whose errors are expensive; `inherit` starts the child from the parent route unless the Host configures a default child route, only when it must work at your capability."
    : "Required. `normal` for routine, checkable, or cheap-to-redo work; `high` for work whose result is directly trusted or whose errors are expensive."
}

test('rc.5 description keeps generic wording, strips route copy, and appends the mode suffix', () => {
  const on = maskDescription(RC5_DESCRIPTION, true)
  assert.match(on, /^Delegate a self-contained task to a subagent/)
  assert.match(on, /This tool starts an independently managed subagent/)
  assert.match(on, /`send_message`/)
  assert.ok(on.endsWith(ON_SUFFIX))
  for (const field of ROUTE_FIELDS) {
    assert.equal(on.includes(field), false, `${field} leaked: ${on}`)
  }
  assert.doesNotMatch(on, /Omit `effort`/)
  assert.doesNotMatch(on, /Changing the route/)
  assert.doesNotMatch(on, /shallow/i)
  assert.doesNotMatch(on, /reopen|retry with High/i)

  const off = maskDescription(RC5_DESCRIPTION, false)
  assert.ok(off.endsWith(OFF_SUFFIX))
  assert.doesNotMatch(off, /inherit/)
  for (const field of ROUTE_FIELDS) {
    assert.equal(off.includes(field), false, `${field} leaked: ${off}`)
  }
})

test('the mode suffixes are the approved contract', () => {
  assert.equal(descriptionSuffix(true), ON_SUFFIX)
  assert.equal(descriptionSuffix(false), OFF_SUFFIX)
  assert.ok(pluginDescription(true).endsWith(ON_SUFFIX))
  assert.ok(pluginDescription(false).endsWith(OFF_SUFFIX))
  assert.doesNotMatch(pluginDescription(false), /inherit/)
})

test('rc.1 description is rewritten by the same sentence filter', () => {
  for (const allowInheritance of [true, false]) {
    const description = maskDescription(RC1_DESCRIPTION, allowInheritance)
    assert.match(description, /^Delegate a self-contained task to a subagent\./)
    assert.match(description, /The child reports results with `send_message`/)
    for (const field of ROUTE_FIELDS) {
      assert.equal(description.includes(field), false, `${field} leaked: ${description}`)
    }
    assert.ok(description.endsWith(allowInheritance ? ON_SUFFIX : OFF_SUFFIX))
  }
})

test('an unrecognised description drops route sentences and keeps the rest', () => {
  const description = maskDescription(
    'Delegate a scoped implementation to a subagent. Set provider, model, and reasoning_effort when you delegate. The child keeps its own context.',
    true,
  )
  assert.match(description, /^Delegate a scoped implementation to a subagent\./)
  assert.match(description, /The child keeps its own context\./)
  assert.equal(description.includes('provider'), false)
  assert.equal(description.includes('model'), false)
  assert.equal(description.includes('reasoning_effort'), false)
  assert.ok(description.endsWith(ON_SUFFIX))
})

test('a description that is only route copy falls back to the plugin-owned copy', () => {
  for (const description of [
    'Supply `provider` and `model` together.',
    'Omit `provider`, `model`, and `reasoning_effort` to use child defaults.',
    '',
    undefined,
  ]) {
    assert.equal(maskDescription(description, true), pluginDescription(true))
    assert.equal(maskDescription(description, false), pluginDescription(false))
  }
  assert.match(pluginDescription(true), /^Delegate a self-contained task to a subagent/)
  assert.match(pluginDescription(true), /`normal` for routine, checkable, or cheap-to-redo work/)
  assert.ok(pluginDescription(true).endsWith(ON_SUFFIX))
  for (const field of ROUTE_FIELDS) {
    assert.equal(pluginDescription(true).includes(field), false, `${field} leaked`)
  }
})

test('OFF mode drops native inheritance and omission copy', () => {
  const inheritance = maskDescription('Delegate a task. Parent inheritance is automatic.', false)
  assert.doesNotMatch(inheritance, /inherit/i)
  assert.ok(inheritance.endsWith(OFF_SUFFIX))

  const omission = maskDescription('Delegate a task. Omit `effort` to inherit the parent route.', true)
  assert.doesNotMatch(omission, /omit|omission|inherit the parent route/i)
  assert.ok(omission.endsWith(ON_SUFFIX))

  const onlyStale = maskDescription('Parent inheritance is automatic.', false)
  assert.equal(onlyStale, pluginDescription(false))
})

test('native arguments preserve non-model parameters', () => {
  assert.deepEqual(
    nativeArguments(
      { cwd: '/tmp', description: 'd', prompt: 'p', name: 'reviewer', agent_preset: 'x', effort: 'high', provider: 'p', model: 'm' },
      { cwd: {}, description: {}, name: {}, prompt: {}, agent_preset: {}, provider: {}, model: {}, reasoning_effort: {} },
    ),
    { cwd: '/tmp', description: 'd', name: 'reviewer', prompt: 'p', agent_preset: 'x' },
  )
})

test('native surface recognition accepts both DSH result shapes and an unknown identity', () => {
  assert.equal(isNativeSubagentDefinition(nativeDefinition().definition), true)
  assert.equal(
    isNativeSubagentDefinition(nativeDefinition({ identity: 'name', rc5Parameters: true, description: RC5_DESCRIPTION }).definition),
    true,
  )
  assert.equal(
    isNativeSubagentDefinition(nativeDefinition({ identity: 'childRef' }).definition),
    true,
    'the identity field must never gate installation',
  )
})

test('native surface recognition rejects foreign or incomplete structures', () => {
  const { definition } = nativeDefinition()
  const cases = [
    ['foreign tool name', { ...definition, name: 'other' }],
    ['empty description', { ...definition, description: '   ' }],
    ['missing output', { ...definition, output: undefined }],
    [
      'missing model-selection parameters',
      { ...definition, parameters: { type: 'object', properties: { prompt: {} } } },
    ],
    ['render is not a function', { ...definition, output: { ...definition.output, render: 'nope' } }],
    [
      'kind is missing',
      {
        ...definition,
        output: {
          ...definition.output,
          schema: { type: 'object', properties: { subagentId: { type: 'string' } } },
        },
      },
    ],
    [
      'kind has another constant',
      {
        ...definition,
        output: {
          ...definition.output,
          schema: {
            type: 'object',
            properties: {
              kind: { type: 'string', const: 'started' },
              subagentId: { type: 'string' },
            },
          },
        },
      },
    ],
  ]
  for (const [label, candidate] of cases) {
    assert.equal(isNativeSubagentDefinition(candidate), false, label)
    assert.ok(nativeContractProblems(candidate).length > 0, label)
  }
})

test('the structural gate reports every missing signal with field names', () => {
  const problems = nativeContractProblems({ name: 'subagent', description: '', parameters: { properties: {} } })
  assert.ok(problems.some((problem) => /description/.test(problem)), problems.join('\n'))
  assert.ok(problems.some((problem) => /provider/.test(problem)), problems.join('\n'))
  assert.ok(problems.some((problem) => /output\.render/.test(problem)), problems.join('\n'))
  assert.ok(problems.some((problem) => /kind/.test(problem)), problems.join('\n'))
  const shape = nativeShape({
    name: 'subagent',
    parameters: { properties: { prompt: {} } },
    output: { schema: { properties: { kind: { const: 'activation' } } } },
  })
  assert.match(shape, /parameters=\[prompt\]/)
  assert.match(shape, /output=\[kind\]/)
})

test('the shape signature distinguishes description and render signals', () => {
  const { definition } = nativeDefinition()
  const valid = nativeShape(definition)
  const emptyDescription = nativeShape({ ...definition, description: '   ' })
  const missingDescription = nativeShape({ ...definition, description: undefined })
  const missingRender = nativeShape({ ...definition, output: { ...definition.output, render: undefined } })
  assert.notEqual(emptyDescription, valid)
  assert.notEqual(missingDescription, valid)
  assert.notEqual(missingRender, valid)
  assert.notEqual(emptyDescription, missingRender)
  assert.match(valid, /description=non-empty/)
  assert.match(valid, /render=function/)
  assert.match(emptyDescription, /description=empty-or-missing/)
  assert.match(missingDescription, /description=empty-or-missing/)
  assert.match(missingRender, /render=not-a-function/)
  assert.equal(
    nativeShape({ ...definition, description: 'Different copy, same shape.' }),
    valid,
    'the signature records the signal, not the copy',
  )
})

test('child identity prefers name over subagentId and ignores unknown fields', () => {
  assert.deepEqual(KNOWN_CHILD_IDENTITY_FIELDS, ['name', 'subagentId'])
  assert.equal(childIdentityField(nativeDefinition({ identity: 'name' }).definition), 'name')
  assert.equal(childIdentityField(nativeDefinition({ identity: 'subagentId' }).definition), 'subagentId')
  const both = nativeDefinition({ identity: 'name' })
  both.definition.output.schema.properties.subagentId = { type: 'string' }
  assert.equal(childIdentityField(both.definition), 'name')
  assert.equal(childIdentityField(nativeDefinition({ identity: 'childRef' }).definition), undefined)
  assert.equal(childIdentityField(undefined), undefined)
  assert.deepEqual(outputPropertyNames(nativeDefinition({ identity: 'childRef' }).definition), ['childRef', 'kind'])
  assert.deepEqual(childIdentityDiagnostic(nativeDefinition({ identity: 'childRef' }).definition), {
    field: undefined,
    known: '"name" and "subagentId"',
    actual: ['childRef', 'kind'],
  })
  assert.equal(childIdentityDiagnostic(nativeDefinition({ identity: 'name' }).definition).field, 'name')
})

test('route-field detection matches names, not unrelated prose', () => {
  assert.equal(mentionsRemovedRouteField('Supply `provider` and `model` together.'), true)
  assert.equal(mentionsRemovedRouteField('Set provider when delegating.'), true)
  assert.equal(mentionsRemovedRouteField('reasoning_effort requires provider.'), true)
  assert.equal(mentionsRemovedRouteField('The model is unsupported.'), true)
  assert.equal(mentionsRemovedRouteField('A model-specific effort.'), true)
  assert.equal(mentionsRemovedRouteField('modelling the route.'), false)
  assert.equal(mentionsRemovedRouteField('providers and models.'), false)
  assert.equal(mentionsRemovedRouteField('The parent route inherits.'), false)
})

test('a missing effort fails before the native call with the mode-specific message', async () => {
  for (const allowInheritance of [true, false]) {
    const { definition, calls } = nativeDefinition()
    const mask = createMaskDefinition(definition, () => ({}), allowInheritance, noDefaultRoute)
    await assert.rejects(mask.execute({ description: 'd', prompt: 'p' }, execution()), (error) => {
      assert.equal(
        error.message,
        `invalid arguments: ${missingEffortViolation(allowInheritance)}`,
      )
      assert.match(error.message, allowInheritance ? /choose `normal`, `high`, or `inherit`/ : /choose `normal` or `high`/)
      return true
    })
    assert.equal(calls.length, 0)
    assert.equal(missingEffortViolation(allowInheritance).includes('inherit'), allowInheritance)
  }
})

test('invalid enum values keep the runtime enum-list message', async () => {
  for (const allowInheritance of [true, false]) {
    const { definition, calls } = nativeDefinition()
    const mask = createMaskDefinition(definition, () => ({}), allowInheritance, noDefaultRoute)
    await assert.rejects(
      mask.execute({ description: 'd', prompt: 'p', effort: 'medium' }, execution()),
      /invalid arguments: "effort" must be one of/,
    )
    assert.equal(calls.length, 0)
  }
})

test('explicit inherit calls the native tool with no route fields and renders the marker', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'name', childIdentity: 'reviewer' })
  const mask = createMaskDefinition(definition, () => ({}), true, noDefaultRoute)
  const exec = execution()
  const value = await mask.execute({ description: 'd', prompt: 'p', effort: 'inherit' }, exec)
  assert.deepEqual(calls, [{ description: 'd', prompt: 'p' }])
  assert.deepEqual(value, { kind: 'activation', name: 'reviewer' })
  const content = mask.finalizeContent(exec, { isError: false, content: [{ type: 'text', text: 'started subagent reviewer' }] })
  assert.deepEqual(content, [
    { type: 'text', text: 'started subagent reviewer' },
    { type: 'text', text: ' (effort: inherit)' },
  ])
})

test('explicit tier translates to native fields and renders the tier', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'name', childIdentity: 'reviewer' })
  const mask = createMaskDefinition(
    definition,
    () => ({
      normal: { provider: 'p', model: 'normal-model' },
      high: { provider: 'p', model: 'high-model', reasoningEffort: 'high' },
    }),
    true,
    noDefaultRoute,
  )
  const exec = execution()
  const value = await mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, exec)
  assert.deepEqual(calls, [
    { description: 'd', prompt: 'p', provider: 'p', model: 'high-model', reasoning_effort: 'high' },
  ])
  assert.deepEqual(value, { kind: 'activation', name: 'reviewer' })
  const content = mask.finalizeContent(exec, { isError: false, content: [{ type: 'text', text: 'started subagent reviewer' }] })
  assert.deepEqual(content, [
    { type: 'text', text: 'started subagent reviewer' },
    { type: 'text', text: ' (effort: high)' },
  ])
})

test('an unconfigured tier makes exactly one parent call and names the rc.5 child', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'name', childIdentity: 'reviewer' })
  const mask = createMaskDefinition(definition, () => ({}), true, noDefaultRoute)
  const exec = execution()
  await mask.execute({ description: 'd', prompt: 'p', effort: 'normal' }, exec)
  assert.deepEqual(calls, [{ description: 'd', prompt: 'p' }])
  const content = mask.finalizeContent(exec, { isError: false, content: [{ type: 'text', text: 'started subagent reviewer' }] })
  assert.match(rendered(content), /effort tier "normal" could not be used because the selected tier is not configured/)
  assert.match(rendered(content), /subagent reviewer started on the parent route instead\.$/)
})

test('unknown child identity still routes and uses generic fallback wording', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'childRef', childIdentity: 'opaque' })
  const mask = createMaskDefinition(definition, () => ({}), true, noDefaultRoute)
  const exec = execution()
  await mask.execute({ description: 'd', prompt: 'p', effort: 'normal' }, exec)
  assert.deepEqual(calls, [{ description: 'd', prompt: 'p' }])
  const content = mask.finalizeContent(exec, { isError: false, content: [{ type: 'text', text: 'started subagent opaque' }] })
  assert.match(rendered(content), /; the subagent started on the parent route instead\.$/)
  assert.doesNotMatch(rendered(content), /opaque started/)
})

test('incomplete tier configuration also makes exactly one parent call', async () => {
  const { definition, calls } = nativeDefinition()
  const mask = createMaskDefinition(definition, () => ({ normal: { provider: 'p' } }), true, noDefaultRoute)
  await mask.execute({ description: 'd', prompt: 'p', effort: 'normal' }, execution())
  assert.deepEqual(calls, [{ description: 'd', prompt: 'p' }])
})

test('a recognized selected-call failure makes exactly one parent call', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'name', childIdentity: 'fallback-child' })
  definition.execute = async (args) => {
    calls.push(args)
    if (args.provider !== undefined) {
      throw new SubagentError('child LLM route "p/m" is not allowed', 'MODEL_ROUTE_NOT_ALLOWED')
    }
    return { kind: 'activation', name: 'fallback-child' }
  }
  const mask = createMaskDefinition(definition, () => ({ normal: { provider: 'p', model: 'm' } }), true, noDefaultRoute)
  const exec = execution()
  await mask.execute({ description: 'd', prompt: 'p', effort: 'normal' }, exec)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1], { description: 'd', prompt: 'p' })
  const content = mask.finalizeContent(exec, { isError: false, content: [{ type: 'text', text: 'started subagent fallback-child' }] })
  assert.match(rendered(content), /not authorized by the current subagent model selection setting/)
  assert.match(rendered(content), /subagent fallback-child started on the parent route instead\.$/)
})

test('a fallback warning names the native default route when one is configured', async () => {
  const { definition, calls } = nativeDefinition({ identity: 'name', childIdentity: 'fallback-child' })
  definition.execute = async (args) => {
    calls.push(args)
    if (args.provider !== undefined) {
      throw new SubagentError('child LLM route "p/m" is not allowed', 'MODEL_ROUTE_NOT_ALLOWED')
    }
    return { kind: 'activation', name: 'fallback-child' }
  }
  const mask = createMaskDefinition(
    definition,
    () => ({ high: { provider: 'p', model: 'm' } }),
    true,
    () => true,
  )
  const exec = execution()
  await mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, exec)
  const content = mask.finalizeContent(exec, {
    isError: false,
    content: [{ type: 'text', text: 'started subagent fallback-child' }],
  })
  assert.match(rendered(content), /started on the native default route instead\.$/)
})

test('unrecognized failures are rethrown without fallback', async () => {
  const failures = [
    new Error('subagent provider "spawn" changed while resolving the child LLM route; retry the delegation'),
    new Error('startup failed'),
    new LlmError('provider overloaded', 'UNKNOWN'),
    new LlmError('auth', 'AUTH'),
  ]
  for (const failure of failures) {
    const { definition, calls } = nativeDefinition()
    definition.execute = async (args) => {
      calls.push(args)
      throw failure
    }
    const mask = createMaskDefinition(definition, () => ({ high: { provider: 'p', model: 'm' } }), true, noDefaultRoute)
    await assert.rejects(mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, execution()), (error) => error === failure)
    assert.equal(calls.length, 1, failure.message)
  }
})

test('cancellation wins over a recognized failure', async () => {
  const { definition, calls } = nativeDefinition()
  const controller = new AbortController()
  definition.execute = async (args) => {
    calls.push(args)
    controller.abort()
    throw new LlmError('missing', 'NO_ADAPTER')
  }
  const mask = createMaskDefinition(definition, () => ({ high: { provider: 'p', model: 'm' } }), true, noDefaultRoute)
  await assert.rejects(mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, execution(controller.signal)))
  assert.equal(calls.length, 1)
})

test('fallback failure propagates without another attempt', async () => {
  const { definition, calls } = nativeDefinition()
  definition.execute = async (args) => {
    calls.push(args)
    if (args.provider !== undefined) throw new LlmError('missing', 'NO_ADAPTER')
    throw new Error('fallback failed')
  }
  const mask = createMaskDefinition(definition, () => ({ high: { provider: 'p', model: 'm' } }), true, noDefaultRoute)
  await assert.rejects(mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, execution()), /fallback failed/)
  assert.equal(calls.length, 2)
})

test('live tier configuration changes affect the next delegation only', async () => {
  const { definition, calls } = nativeDefinition()
  let config = { high: { provider: 'p', model: 'first' } }
  const mask = createMaskDefinition(definition, () => config, true, noDefaultRoute)
  await mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, execution())
  config = { high: { provider: 'p', model: 'second' } }
  await mask.execute({ description: 'd', prompt: 'p', effort: 'high' }, execution())
  assert.deepEqual(calls.map((call) => call.model), ['first', 'second'])
})

test('a failed execution appends no content', async () => {
  const { definition } = nativeDefinition()
  const mask = createMaskDefinition(definition, () => ({}), true, noDefaultRoute)
  const exec = execution()
  await mask.execute({ description: 'd', prompt: 'p', effort: 'normal' }, exec)
  assert.equal(mask.finalizeContent(exec, { isError: true, content: [{ type: 'text', text: 'Error' }] }), undefined)
})

test('discovery ON reports the inherit entry and tier status without routes', () => {
  const config = { normal: { provider: 'p', model: 'normal-secret-route' } }
  const text = discoveryText(config, true)
  assert.equal(
    text,
    [
      'Effort tiers for `subagent`:',
      '- normal: routine, checkable, or cheap-to-redo work. Status: configured.',
      '- high: work whose result is directly trusted or whose errors are expensive. Status: not configured.',
      '- inherit: starts the child from the parent route unless the Host configures a default child route, only when it must work at your capability. Not an effort tier; not subject to the native allowlist.',
      '`effort` is required; a call without it is rejected before a child starts. Selecting a configured tier uses its route; an unconfigured or unauthorized tier warns and starts the child on the fallback route (the parent route, or the Host default route when configured) instead.',
      "Tier selection never adds Subagent authorization. Configure both tiers on this plugin's Configure page under Plugins; the native authorization setting is read at each delegation, so a change applies to the next call in every Session.",
    ].join('\n'),
  )
  assert.doesNotMatch(text, /normal-secret-route/)
  assert.doesNotMatch(text, /omission|Omit `effort`/)
})

test('discovery OFF drops the inherit entry and states that inheritance is disabled', () => {
  const text = discoveryText({}, false)
  assert.equal(
    text,
    [
      'Effort tiers for `subagent`:',
      '- normal: routine, checkable, or cheap-to-redo work. Status: not configured.',
      '- high: work whose result is directly trusted or whose errors are expensive. Status: not configured.',
      '`effort` is required; a call without it is rejected before a child starts. Parent route inheritance is disabled by this plugin\'s setting, so only `normal` and `high` are accepted. Selecting a configured tier uses its route; an unconfigured or unauthorized tier warns and starts the child on the fallback route (the parent route, or the Host default route when configured) instead.',
      "Tier selection never adds Subagent authorization. Configure both tiers on this plugin's Configure page under Plugins; the native authorization setting is read at each delegation, so a change applies to the next call in every Session.",
    ].join('\n'),
  )
  assert.doesNotMatch(text, /- inherit:/)
  assert.doesNotMatch(text, /omission|Omit `effort`/)
})

test('the discovery definition follows the mode and exposes no route parameters', () => {
  for (const allowInheritance of [true, false]) {
    const discovery = createDiscoveryDefinition(() => ({}), allowInheritance)
    assert.equal(discovery.name, 'list_subagent_models')
    assert.equal(discovery.description, DISCOVERY_DESCRIPTION)
    assert.deepEqual(Object.keys(discovery.parameters.properties), [])
    assert.equal(discovery.output.schema.type, 'string')
    const text = discovery.execute()
    assert.equal(text.includes('- inherit:'), allowInheritance)
    assert.equal(text.includes('Parent route inheritance is disabled'), !allowInheritance)
  }
})

test('the discovery description is the approved contract', () => {
  assert.equal(
    DISCOVERY_DESCRIPTION,
    'Inspect the `effort` values accepted by `subagent` without changing the current Agent. Returns the accepted values, tier configuration status, the required-selection rule, and Parent-fallback behavior. It never returns raw provider/model routes or claims that a route is authorized.',
  )
  assert.doesNotMatch(DISCOVERY_DESCRIPTION, /omission|Omit `effort`/)
})

test('the prompt template carries the complete 0.3.0 guidance', () => {
  const single = promptSectionText(['subagent'], 8)
  assert.match(single, /continue useful work while they run/)
  assert.match(single, /The concurrency limit of all the subagents is 8\./)
  assert.match(single, /Collect the subagent results required to complete the task before giving the user a final answer\./)
  assert.match(
    single,
    /Bash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly\. The agent integrating the work must review the final diff and run relevant tests\./,
  )
  assert.match(single, /Start independent delegations with `subagent` together/)
  assert.match(promptSectionText(['subagent', 'subagent_fork']), /with `subagent` or `subagent_fork` together/)
  assert.doesNotMatch(promptSectionText(['subagent']), /concurrency limit/)
})
