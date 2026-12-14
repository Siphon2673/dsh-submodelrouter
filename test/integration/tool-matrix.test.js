import test from 'node:test'
import assert from 'node:assert/strict'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { createHarness, contentText, MISSING_PROVIDER, PROVIDER } from '../helpers/harness.js'
import { descriptionSuffix, DISCOVERY_DESCRIPTION } from '../../lib/definitions.js'
import { install } from '../../lib/host.js'

/** A minimal foreign or fork delegation definition. */
function fakeDelegation(name, extra = {}) {
  return defineTool({
    name,
    description: `${name} foreign definition`,
    parameters: { description: { type: 'string', required: true }, prompt: { type: 'string', required: true }, ...extra },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, const: 'activation' },
          name: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `${name} started ${value.name}` }],
    },
    async execute() {
      return { kind: 'activation', name: `${name}-child` }
    },
  })
}

test('mask exposes a required effort and mode-dependent semantics', async () => {
  const on = await createHarness({ config: {} })
  try {
    const scope = scopeOf(on.agent.ctx)
    const schema = on.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent')
    assert.deepEqual(Object.keys(schema.parameters.properties), ['description', 'name', 'prompt', 'effort'])
    assert.deepEqual(schema.parameters.required, ['description', 'prompt', 'effort'])
    assert.deepEqual(schema.parameters.properties.effort.enum, ['normal', 'high', 'inherit'])
    assert.ok(schema.parameters.properties.effort.description.startsWith('Required.'))
    assert.ok(schema.description.endsWith(descriptionSuffix(true)))
    assert.doesNotMatch(schema.description, /`provider`|`model`|`reasoning_effort`/)
    assert.doesNotMatch(schema.description, /Parent fallback|warns and starts|unconfigured|unauthorized/i)
    assert.doesNotMatch(schema.description, /shallow/i)
    const discovery = on.ctx.tools.getAll(scope).find((tool) => tool.name === 'list_subagent_models')
    assert.equal(discovery.description, DISCOVERY_DESCRIPTION)
    assert.deepEqual(Object.keys(discovery.parameters.properties), [])
    const discovered = await on.call('list_subagent_models', {})
    assert.equal(discovered.isError, false)
    assert.match(contentText(discovered), /- inherit:/)
    assert.doesNotMatch(contentText(discovered), /Omit `effort`|omission/)
  } finally {
    await on.dispose()
  }

  const off = await createHarness({ config: { allowInheritance: false } })
  try {
    const scope = scopeOf(off.agent.ctx)
    const schema = off.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent')
    assert.deepEqual(schema.parameters.required, ['description', 'prompt', 'effort'])
    assert.deepEqual(schema.parameters.properties.effort.enum, ['normal', 'high'])
    assert.ok(schema.description.endsWith(descriptionSuffix(false)))
    assert.doesNotMatch(schema.description, /inherit/)
    assert.doesNotMatch(schema.description, /`provider`|`model`|`reasoning_effort`/)
    const discovered = await off.call('list_subagent_models', {})
    assert.equal(discovered.isError, false)
    assert.doesNotMatch(contentText(discovered), /- inherit:/)
    assert.match(contentText(discovered), /Parent route inheritance is disabled/)
  } finally {
    await off.dispose()
  }
})

test('a missing effort fails before a child starts with the mode-specific error', async () => {
  const on = await createHarness({ config: {} })
  try {
    const result = await on.delegate({ description: 'missing', prompt: 'do it' })
    assert.equal(result.isError, true)
    assert.equal(result.error.info?.code, 'INVALID_ARGS')
    assert.equal(result.error.message, 'invalid arguments: `effort` is required; choose `normal`, `high`, or `inherit`')
    assert.equal(on.liveAgents(), 1)
  } finally {
    await on.dispose()
  }

  const off = await createHarness({ config: { allowInheritance: false } })
  try {
    const result = await off.delegate({ description: 'missing', prompt: 'do it' })
    assert.equal(result.isError, true)
    assert.equal(result.error.info?.code, 'INVALID_ARGS')
    assert.equal(result.error.message, 'invalid arguments: `effort` is required; choose `normal` or `high`')
    assert.equal(off.liveAgents(), 1)
  } finally {
    await off.dispose()
  }
})

test('explicit inherit starts a child on the parent route and renders the marker without a warning', async () => {
  const h = await createHarness({
    config: { normal: { provider: PROVIDER, model: 'child-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const result = await h.delegate({ description: 'inherit', prompt: 'do it', effort: 'inherit' })
    assert.equal(result.isError, false)
    assert.equal(contentText(result), `started subagent ${result.value.name} (effort: inherit)`)
    assert.doesNotMatch(contentText(result), /Warning/)
    const child = await h.child(result.value.name)
    assert.equal(child.provider, PROVIDER)
    assert.equal(child.model, 'parent-model')
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('normal and high select their configured routes and efforts', async () => {
  const h = await createHarness({
    config: {
      normal: { provider: PROVIDER, model: 'child-model' },
      high: { provider: PROVIDER, model: 'high-model', reasoningEffort: 'high' },
    },
    policy: [
      { provider: PROVIDER, model: 'child-model' },
      { provider: PROVIDER, model: 'high-model' },
    ],
  })
  try {
    const normal = await h.delegate({ description: 'normal', prompt: 'do it', effort: 'normal' })
    assert.equal(normal.isError, false)
    assert.equal(contentText(normal), `started subagent ${normal.value.name} (effort: normal)`)
    assert.equal((await h.child(normal.value.name)).model, 'child-model')

    const high = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(high.isError, false)
    assert.equal(contentText(high), `started subagent ${high.value.name} (effort: high)`)
    const child = await h.child(high.value.name)
    assert.equal(child.provider, PROVIDER)
    assert.equal(child.model, 'high-model')
    assert.equal(child.reasoningEffort, 'high')
    assert.equal(h.liveAgents(), 3)
  } finally {
    await h.dispose()
  }
})

test('both tiers may share one route with different efforts', async () => {
  const h = await createHarness({
    config: {
      normal: { provider: PROVIDER, model: 'child-model', reasoningEffort: 'low' },
      high: { provider: PROVIDER, model: 'child-model', reasoningEffort: 'high' },
    },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const normal = await h.delegate({ description: 'normal', prompt: 'do it', effort: 'normal' })
    const high = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(normal.isError, false)
    assert.equal(high.isError, false)
    assert.equal((await h.child(normal.value.name)).model, 'child-model')
    assert.equal((await h.child(normal.value.name)).reasoningEffort, 'low')
    assert.equal((await h.child(high.value.name)).model, 'child-model')
    assert.equal((await h.child(high.value.name)).reasoningEffort, 'high')
  } finally {
    await h.dispose()
  }
})

test('invalid enum values fail before execution and create no child', async () => {
  const on = await createHarness({ config: { high: { provider: PROVIDER, model: 'high-model' } } })
  try {
    const result = await on.delegate({ description: 'bad', prompt: 'do it', effort: 'medium' })
    assert.equal(result.isError, true)
    assert.equal(result.error.info?.code, 'INVALID_ARGS')
    assert.match(result.error.message, /must be one of \["normal","high","inherit"\]/)
    assert.equal(on.liveAgents(), 1)
  } finally {
    await on.dispose()
  }

  const off = await createHarness({ config: { allowInheritance: false } })
  try {
    const result = await off.delegate({ description: 'bad', prompt: 'do it', effort: 'inherit' })
    assert.equal(result.isError, true)
    assert.equal(result.error.info?.code, 'INVALID_ARGS')
    assert.match(result.error.message, /must be one of \["normal","high"\]/)
    assert.equal(off.liveAgents(), 1)
  } finally {
    await off.dispose()
  }
})

test('an unauthorized configured route warns and creates one parent-route child', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    const text = contentText(result)
    assert.match(
      text,
      /Warning: effort tier "high" could not be used because its route is not authorized by the current subagent model selection setting/,
    )
    assert.match(text, new RegExp(`${result.value.name} started on the parent route instead`))
    const child = await h.child(result.value.name)
    assert.equal(child.provider, PROVIDER)
    assert.equal(child.model, 'parent-model')
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('a disabled Host model-selection setting limits explicit selection to the parent route', async () => {
  const h = await createHarness({ config: { high: { provider: PROVIDER, model: 'high-model' } } })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(
      contentText(result),
      /not authorized by the current subagent model selection setting/,
    )
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
  } finally {
    await h.dispose()
  }
})

test('a legacy Session policy event no longer authorizes a route', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    h.agent.session.append('subagent/model-selection-policy', {
      allowedModels: [{ provider: PROVIDER, model: 'high-model' }],
    })
    const result = await h.delegate({ description: 'legacy', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /not authorized by the current subagent model selection setting/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
  } finally {
    await h.dispose()
  }
})

test('a configured native default route receives Parent fallback with accurate wording', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
    defaultModel: { provider: PROVIDER, model: 'child-model' },
  })
  try {
    const result = await h.delegate({ description: 'default', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /started on the native default route instead\.$/)
    assert.equal((await h.child(result.value.name)).model, 'child-model')
  } finally {
    await h.dispose()
  }
})

test('an unsupported reasoning effort warns and creates one parent-route child', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'child-model', reasoningEffort: 'ultra' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /its reasoning effort is not supported by the model/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('OFF mode still warns and creates one parent-route child for unsupported reasoning effort', async () => {
  const h = await createHarness({
    config: {
      allowInheritance: false,
      high: { provider: PROVIDER, model: 'child-model', reasoningEffort: 'ultra' },
    },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const before = h.liveAgents()
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /its reasoning effort is not supported by the model/)
    assert.match(contentText(result), /started on the parent route instead\.$/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents() - before, 1)
  } finally {
    await h.dispose()
  }
})

test('a missing adapter follows the one-fallback policy', async () => {
  const h = await createHarness({
    config: { high: { provider: MISSING_PROVIDER, model: 'model' } },
    policy: [{ provider: MISSING_PROVIDER, model: 'model' }],
  })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /its provider or model is not currently available/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('an unknown model on the reviewed adapter follows the one-fallback policy', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'missing-model' } },
    policy: [{ provider: PROVIDER, model: 'missing-model' }],
  })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /its provider or model is not currently available/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
  } finally {
    await h.dispose()
  }
})

test('a cancelled call creates no child and does not fall back', async () => {
  const h = await createHarness({ config: { high: { provider: PROVIDER, model: 'high-model' } } })
  try {
    const controller = new AbortController()
    controller.abort()
    const result = await h.delegate(
      { description: 'high', prompt: 'do it', effort: 'high' },
      { signal: controller.signal },
    )
    assert.equal(result.isError, true)
    assert.match(result.error.info?.code ?? '', /^ABORTED/)
    assert.equal(h.liveAgents(), 1)
  } finally {
    await h.dispose()
  }
})

test('an explicit result matches the pinned fixture', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
  })
  try {
    const explicit = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(explicit.isError, false)
    assert.deepEqual(Object.keys(explicit.value).sort(), ['kind', 'name'])
    assert.equal(contentText(explicit), `started subagent ${explicit.value.name} (effort: high)`)
  } finally {
    await h.dispose()
  }
})

test('a fallback result matches the pinned fixture', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const fallback = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(fallback.isError, false)
    assert.deepEqual(Object.keys(fallback.value).sort(), ['kind', 'name'])
    assert.equal(
      contentText(fallback),
      `started subagent ${fallback.value.name}\n\nWarning: effort tier "high" could not be used because its route is not authorized by the current subagent model selection setting; subagent ${fallback.value.name} started on the parent route instead.`,
    )
  } finally {
    await h.dispose()
  }
})

test('discovery reports tier-only status, the selection rule, and follows the mode', async () => {
  const h = await createHarness({
    config: {
      normal: { provider: PROVIDER, model: 'normal-model' },
      high: { provider: PROVIDER, model: 'high-model', reasoningEffort: 'high' },
    },
  })
  try {
    const result = await h.call('list_subagent_models', {})
    assert.equal(result.isError, false)
    const text = contentText(result)
    assert.match(text, /normal: .*Status: configured/)
    assert.match(text, /high: .*Status: configured/)
    assert.match(text, /- inherit:/)
    assert.match(text, /`effort` is required; a call without it is rejected before a child starts/)
    assert.doesNotMatch(text, /normal-model|high-model/)
    assert.doesNotMatch(text, /is authorized/i)
    assert.doesNotMatch(text, /authorized:\s*(yes|true)/i)
    assert.doesNotMatch(text, /Omit `effort`|omission/)
    assert.match(text, /never adds Subagent authorization/)
  } finally {
    await h.dispose()
  }

  const off = await createHarness({ config: { allowInheritance: false } })
  try {
    const result = await off.call('list_subagent_models', {})
    const text = contentText(result)
    assert.doesNotMatch(text, /- inherit:/)
    assert.match(text, /Parent route inheritance is disabled/)
  } finally {
    await off.dispose()
  }
})

test('prompt guidance and depth are restored without an extra routing nudge', async () => {
  const h = await createHarness({ config: {} })
  try {
    const scope = scopeOf(h.agent.ctx)
    const globalFork = h.ctx.tools.register(fakeDelegation('subagent_fork'))
    try {
      const assembly = await h.ctx.systemPrompt.assemble(assembleContextFor(h.agent))
      const section = assembly.sections.find((entry) => entry.name === 'tool:subagent')
      assert.ok(section)
      assert.equal(
        section.text,
        'Start independent delegations with `subagent` or `subagent_fork` together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is 8. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.',
      )
      const tierSentences = section.text
        .split(/(?<=\.)\s+/)
        .filter((sentence) => /normal|high|tier/i.test(sentence))
      assert.deepEqual(tierSentences, [])
    } finally {
      globalFork()
    }

    const result = await h.delegate({ description: 'depth', prompt: 'do it', effort: 'inherit' })
    assert.equal(result.isError, false)
    const child = (await h.child(result.value.name)).agent
    const childAssembly = await h.ctx.systemPrompt.assemble(assembleContextFor(child))
    const depth = childAssembly.contexts.find((entry) => entry.name === 'tool:subagent:depth')
    assert.equal(
      depth?.text,
      'Delegation depth for `subagent`: current 1, maximum 1, remaining levels 0. Do not call `subagent` at this depth; carry out the work directly.',
    )
    assert.ok(h.ctx.tools.get('subagent', scope))
  } finally {
    await h.dispose()
  }
})

test('fork definitions are untouched by the mask', async () => {
  const h = await createHarness({ config: {} })
  try {
    const scope = scopeOf(h.agent.ctx)
    const fork = fakeDelegation('subagent_fork', { provider: { type: 'string' }, model: { type: 'string' } })
    h.agent.ctx.tools.register(fork)
    assert.equal(h.ctx.tools.get('subagent_fork', scope), fork)
    assert.deepEqual(Object.keys(h.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent_fork').parameters.properties), [
      'description',
      'prompt',
      'provider',
      'model',
    ])
  } finally {
    await h.dispose()
  }
})

test('a controlled provider startup error is rethrown without Parent fallback', async () => {
  let startCalls = 0
  const failing = {
    name: 'failing',
    capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: true },
    inheritsParentContext: false,
    async start() {
      startCalls += 1
      throw new Error('controlled provider startup failure')
    },
  }
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
    providers: [failing],
    toolProvider: 'failing',
  })
  try {
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, true)
    assert.match(result.error.message, /controlled provider startup failure/)
    assert.doesNotMatch(contentText(result), /started on the parent route/)
    assert.equal(startCalls, 1, 'a fallback would start the provider a second time')
    assert.equal(h.liveAgents(), 1)
  } finally {
    await h.dispose()
  }
})

test('a depth rejection from a child is rethrown without Parent fallback', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
  })
  try {
    const first = await h.delegate({ description: 'first', prompt: 'do it', effort: 'high' })
    assert.equal(first.isError, false)
    const child = (await h.child(first.value.name)).agent
    assert.ok(child)
    const result = await h.ctx.tools.execute({
      calls: [
        {
          type: 'tool-call',
          id: 'depth-call',
          name: 'subagent',
          arguments: JSON.stringify({ description: 'nested', prompt: 'nest', effort: 'high' }),
        },
      ],
      signal: new AbortController().signal,
      agent: child,
    })
    const settled = result.results[0].result
    assert.equal(settled.isError, true)
    assert.match(settled.error.message, /depth/i)
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('incomplete tier configuration warns and creates one parent-route child', async () => {
  const h = await createHarness({ config: false })
  try {
    install(h.ctx, { normal: { get: () => ({ provider: PROVIDER }) } })
    const result = await h.delegate({ description: 'incomplete', prompt: 'do it', effort: 'normal' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /the selected tier is not configured/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents(), 2)
  } finally {
    await h.dispose()
  }
})

test('an unknown adapter failure is rethrown without Parent fallback', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'generic-model' } },
    policy: [{ provider: PROVIDER, model: 'generic-model' }],
    genericFailures: ['generic-model'],
  })
  try {
    const result = await h.delegate({ description: 'unknown', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, true)
    assert.match(result.error.message, /controlled unknown adapter failure/)
    assert.equal(h.liveAgents(), 1)
  } finally {
    await h.dispose()
  }
})

test('a native provider generation change is rethrown without Parent fallback', async () => {
  // A non-continuable provider takes the native route preflight, which is where
  // DSH re-checks the provider generation before starting the child.
  let startCalls = 0
  const switching = {
    name: 'switching',
    capabilities: { agentOptions: true, agentPreset: false, outputSchema: false, depthLimit: true },
    inheritsParentContext: false,
    async start() {
      startCalls += 1
      throw new Error('a generation change must fail before the provider starts')
    },
  }
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
    providers: [switching],
    toolProvider: 'switching',
  })
  try {
    const service = h.ctx.subagents
    const original = service.getProvider.bind(service)
    service.getProvider = (name) => {
      const provider = original(name)
      return name === 'switching' && provider !== undefined ? { ...provider } : provider
    }
    const result = await h.delegate({ description: 'generation', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, true)
    assert.match(result.error.message, /changed while resolving the child LLM route/)
    assert.equal(startCalls, 0)
    assert.equal(h.liveAgents(), 1)
  } finally {
    await h.dispose()
  }
})

test('failure of the one Parent fallback propagates without another attempt', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'child-model', reasoningEffort: 'ultra' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    let fallbackCalls = 0
    h.ctx.subagents.startActivation = async () => {
      fallbackCalls += 1
      throw new Error('controlled fallback startup failure')
    }
    const result = await h.delegate({ description: 'fallback', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, true)
    assert.match(result.error.message, /controlled fallback startup failure/)
    assert.equal(fallbackCalls, 1)
    assert.equal(h.liveAgents(), 1)
  } finally {
    await h.dispose()
  }
})

test('a native row without model selection fails activation instead of silently ignoring tiers', async () => {
  const h = await createHarness({ config: false })
  try {
    await h.toolSubagentFiber.dispose()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const disposeMalformed = h.ctx.tools.register(fakeDelegation('subagent'))
    try {
      const scope = scopeOf(h.agent.ctx)
      const before = h.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent')
      assert.equal(before.parameters.properties.provider, undefined)
      await assert.rejects(
        h.mountRouter({}),
        /refusing to activate because the visible "subagent" tool does not match the reviewed native structure/,
      )
      assert.deepEqual(
        h.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent'),
        before,
        'a rejected activation must leave the native delegation surface untouched',
      )
    } finally {
      disposeMalformed()
    }
  } finally {
    await h.dispose()
  }
})

test('a capacity rejection is rethrown without Parent fallback', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
    maxActiveSubagents: 1,
    holdText: 'hold child',
  })
  try {
    const first = await h.delegate({ description: 'held', prompt: 'hold child', effort: 'high' })
    assert.equal(first.isError, false)
    const child = (await h.child(first.value.name)).agent
    const deadline = Date.now() + 5000
    while (child?.status !== 'running' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(child?.status, 'running')

    let startCalls = 0
    const startActivation = h.ctx.subagents.startActivation.bind(h.ctx.subagents)
    h.ctx.subagents.startActivation = async (...args) => {
      startCalls += 1
      return await startActivation(...args)
    }
    const second = await h.delegate({ description: 'second', prompt: 'second', effort: 'high' })
    assert.equal(second.isError, true)
    assert.match(second.error.message, /active|capacity|limit/i)
    assert.equal(startCalls, 1, 'a fallback would attempt startActivation a second time')
    assert.equal(h.liveAgents(), 2)
    h.adapter.release()
    await child.whenIdle()
  } finally {
    h.adapter.release()
    await h.dispose()
  }
})

test('OFF mode still warns and creates one parent-route child for an unconfigured tier', async () => {
  const h = await createHarness({
    config: { allowInheritance: false, high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
  })
  try {
    const before = h.liveAgents()
    const result = await h.delegate({ description: 'normal', prompt: 'do it', effort: 'normal' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /the selected tier is not configured/)
    assert.match(contentText(result), /started on the parent route instead\.$/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents() - before, 1)
  } finally {
    await h.dispose()
  }
})

test('OFF mode still warns and creates one parent-route child for a configured but unauthorized route', async () => {
  const h = await createHarness({
    config: { allowInheritance: false, high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'child-model' }],
  })
  try {
    const before = h.liveAgents()
    const result = await h.delegate({ description: 'high', prompt: 'do it', effort: 'high' })
    assert.equal(result.isError, false)
    assert.match(contentText(result), /not authorized by the current subagent model selection setting/)
    assert.equal((await h.child(result.value.name)).model, 'parent-model')
    assert.equal(h.liveAgents() - before, 1)
  } finally {
    await h.dispose()
  }
})

test('an output/render failure after execute is rethrown without Parent fallback', async () => {
  const h = await createHarness({
    config: { high: { provider: PROVIDER, model: 'high-model' } },
    policy: [{ provider: PROVIDER, model: 'high-model' }],
  })
  const native = h.native('subagent')
  const originalRender = native.output.render
  const originalExecute = native.execute
  let executeCalls = 0
  try {
    native.output.render = () => {
      throw new Error('controlled render failure')
    }
    native.execute = async (args, exec) => {
      executeCalls += 1
      return await originalExecute.call(native, args, exec)
    }
    const fiber = await h.mountRouter({ high: { provider: PROVIDER, model: 'high-model' } })
    try {
      const before = h.liveAgents()
      const result = await h.delegate({ description: 'render', prompt: 'do it', effort: 'high' })
      assert.equal(result.isError, true)
      assert.match(result.error.message, /controlled render failure/)
      assert.equal(executeCalls, 1, 'a fallback would call the native execution a second time')
      assert.doesNotMatch(contentText(result), /Warning:|parent route/)
      assert.equal(h.liveAgents() - before, 1, 'the selected execution still created exactly one child')
    } finally {
      await fiber.dispose()
    }
  } finally {
    native.output.render = originalRender
    native.execute = originalExecute
    await h.dispose()
  }
})

test('a test-only same-structure external-provider row is adapted with the documented limitation', async () => {
  const h = await createHarness({ config: false })
  const calls = []
  try {
    await h.toolSubagentFiber.dispose()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const external = {
      name: 'subagent',
      description:
        'Delegate a self-contained task to an external-provider subagent. The subagent returns its result. Omit `provider`, `model`, and `reasoning_effort` to use child defaults.',
      parameters: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          prompt: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          reasoning_effort: { type: 'string' },
        },
        required: ['description', 'prompt'],
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            kind: { type: 'string', const: 'activation' },
            name: { type: 'string' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: `external started ${value.name}` }],
      },
      async execute(args) {
        calls.push(args)
        return { kind: 'activation', name: 'external-child' }
      },
    }
    const disposeExternal = h.ctx.tools.register(external)
    const fiber = await h.mountRouter({
      normal: { provider: PROVIDER, model: 'child-model' },
      high: { provider: PROVIDER, model: 'high-model' },
    })
    try {
      const scope = scopeOf(h.agent.ctx)
      const schema = h.ctx.tools.getAll(scope).find((tool) => tool.name === 'subagent')
      assert.deepEqual(schema.parameters.properties.effort.enum, ['normal', 'high', 'inherit'])
      assert.equal(schema.parameters.properties.provider, undefined)
      assert.deepEqual(
        Object.keys(schema.parameters.properties),
        ['description', 'prompt', 'effort'],
      )
      assert.match(schema.description, /only when the child must work at your capability/)
      const result = await h.delegate({ description: 'external', prompt: 'do it', effort: 'normal' })
      assert.equal(result.isError, false)
      assert.equal(contentText(result), 'external started external-child (effort: normal)')
      assert.deepEqual(calls, [
        { description: 'external', prompt: 'do it', provider: PROVIDER, model: 'child-model' },
      ])
    } finally {
      await fiber.dispose()
      disposeExternal()
    }
  } finally {
    await h.dispose()
  }
})
