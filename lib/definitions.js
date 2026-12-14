/**
 * Model-facing tool definitions and prompt contributions installed into one
 * Agent's scope.
 *
 * The mask reuses the captured native tool's output contract and execution for
 * everything except the model-facing form: it removes the raw route fields,
 * adds the required `effort` enum for the current inheritance mode, translates
 * a selected tier or explicit `inherit` into native execution, and appends the
 * tier marker or Parent-fallback warning to the rendered result.
 *
 * @module dsh-submodelrouter/definitions
 */
import { ToolArgsError, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import { readTier, tierStatus } from './config.js'
import {
  classifySelectedFailure,
  parentFallbackWarning,
  REASON_NOT_CONFIGURED,
  effortSuffix,
} from './fallback.js'

/** Raw native route fields the mask removes from the model-facing schema. */
const ROUTE_FIELDS = ['provider', 'model', 'reasoning_effort']
const MODEL_FIELDS = new Set(ROUTE_FIELDS)

/** Native delegation parameters the adapter relies on. */
const REQUIRED_PARAMETERS = ['description', 'prompt', ...ROUTE_FIELDS]

/** Child identity fields the plugin understands, in priority order. */
export const KNOWN_CHILD_IDENTITY_FIELDS = ['name', 'subagentId']

/** One-line meaning shared by the model-facing tier copy. */
const TIER_MEANING = {
  normal: 'routine, checkable, or cheap-to-redo work',
  high: 'work whose result is directly trusted or whose errors are expensive',
}

/** Shared capability wording for both model-facing copy modes. */
const TIER_CAPABILITY_COPY = `\`normal\` for ${TIER_MEANING.normal}; \`high\` for ${TIER_MEANING.high}`

/** ON-mode `effort` parameter description. */
const EFFORT_DESCRIPTION_ON = `Required. ${TIER_CAPABILITY_COPY}; \`inherit\` starts the child from the parent route unless the Host configures a default child route, only when it must work at your capability.`

/** OFF-mode `effort` parameter description. */
const EFFORT_DESCRIPTION_OFF = `Required. ${TIER_CAPABILITY_COPY}.`

/** ON-mode description suffix appended to the native preamble. */
const DESCRIPTION_SUFFIX_ON = `\`effort\` is required and selects how much capability to spend on this delegation: ${TIER_CAPABILITY_COPY}; \`inherit\` starts the child from the parent route unless the Host configures a default child route, only when the child must work at your capability.`

/** OFF-mode description suffix appended to the native preamble. */
const DESCRIPTION_SUFFIX_OFF = `\`effort\` is required and selects how much capability to spend on this delegation: ${TIER_CAPABILITY_COPY}.`

/** Generic native preamble used when the captured description cannot be rewritten. */
const PLUGIN_PREAMBLE =
  "Delegate a self-contained task to a subagent (a separate agent that works in its own context) to offload focused, independent work — research, a scoped implementation, an analysis — so it does not consume this conversation's context. The subagent returns its result, not its intermediate steps."

/** Discovery tool description (both modes). */
export const DISCOVERY_DESCRIPTION =
  "Inspect the `effort` values accepted by `subagent` without changing the current Agent. Returns the accepted values, tier configuration status, the required-selection rule, and Parent-fallback behavior. It never returns raw provider/model routes or claims that a route is authorized."

/** One removed route field named as a parameter. */
const REMOVED_ROUTE_FIELD = new RegExp(`(?:^|[^\\w])(?:${ROUTE_FIELDS.join('|')})(?=$|[^\\w])`)

/**
 * The delegation prompt section with placeholders for the visible tool list
 * and, when the subagent service exposes it, the shared concurrency limit.
 */
const PROMPT_SECTION_TEMPLATE =
  'Start independent delegations with {tools} together in one assistant message and continue useful work while they run.{limit} When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.\n\nBash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.'

/**
 * Render the delegation prompt section for the visible delegation tools.
 * @param {readonly string[]} toolNames - visible delegation tool names.
 * @param {number} [maxActiveSubagents] - shared concurrency limit, when the
 *   running DSH exposes it.
 * @returns {string} prompt section text.
 */
export function promptSectionText(toolNames, maxActiveSubagents) {
  const names = toolNames.map((name) => `\`${name}\``).join(' or ')
  const limit =
    typeof maxActiveSubagents === 'number'
      ? ` The concurrency limit of all the subagents is ${maxActiveSubagents}.`
      : ''
  return PROMPT_SECTION_TEMPLATE.replace('{tools}', () => names).replace('{limit}', () => limit)
}

/**
 * Coerce a candidate to a plain object without throwing on `null`.
 * @param {unknown} value - candidate.
 * @returns {Record<string, any> | undefined} plain object or undefined.
 */
function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, any>} */ (value)
    : undefined
}

/**
 * Read the native output schema properties.
 * @param {unknown} definition - definition visible above the Agent scope.
 * @returns {Record<string, any>} output property schemas; empty when absent.
 */
function outputProperties(definition) {
  const tool = asRecord(definition)
  return asRecord(tool?.output?.schema?.properties) ?? {}
}

/**
 * Stable description of the fields actually detected on a captured definition.
 * @param {unknown} definition - definition visible above the Agent scope.
 * @returns {string} shape signature.
 */
export function nativeShape(definition) {
  const tool = asRecord(definition)
  if (tool === undefined) return 'definition=(not an object)'
  const parameters = Object.keys(asRecord(tool.parameters?.properties) ?? {}).sort()
  const output = outputProperties(tool)
  const kind = asRecord(output.kind)
  const description =
    typeof tool.description === 'string' && tool.description.trim().length > 0 ? 'non-empty' : 'empty-or-missing'
  const render = typeof tool.output?.render === 'function' ? 'function' : 'not-a-function'
  return `name=${JSON.stringify(tool.name)} parameters=[${parameters.join(', ')}] output=[${Object.keys(output).sort().join(', ')}] kind.const=${JSON.stringify(kind?.const)} description=${description} render=${render}`
}

/**
 * List every structural signal that does not match the reviewed native surface.
 * @param {unknown} definition - definition visible above the Agent scope.
 * @returns {string[]} problems; empty means the definition can be adapted.
 */
export function nativeContractProblems(definition) {
  const tool = asRecord(definition)
  if (tool === undefined) return ['the definition is not an object']
  /** @type {string[]} */
  const problems = []
  if (tool.name !== 'subagent') problems.push(`tool name is ${JSON.stringify(tool.name)}, expected "subagent"`)
  if (typeof tool.description !== 'string' || tool.description.trim().length === 0) {
    problems.push('description is not a non-empty string')
  }
  const properties = asRecord(tool.parameters?.properties)
  if (properties === undefined) {
    problems.push('parameters.properties is missing')
  } else {
    const missing = REQUIRED_PARAMETERS.filter((name) => properties[name] === undefined)
    if (missing.length > 0) problems.push(`parameters are missing ${missing.map((name) => `\`${name}\``).join(', ')}`)
  }
  if (typeof tool.output?.render !== 'function') problems.push('output.render is not a function')
  const output = outputProperties(tool)
  const kind = asRecord(output.kind)
  if (kind === undefined) problems.push('output.schema.properties.kind is missing')
  else if (kind.const !== 'activation') {
    problems.push(`output kind const is ${JSON.stringify(kind.const)}, expected "activation"`)
  }
  return problems
}

/**
 * Whether a captured definition is the reviewed native `subagent` surface.
 * @param {unknown} definition - definition visible above the Agent scope.
 * @returns {boolean} whether the definition is safe to adapt.
 */
export function isNativeSubagentDefinition(definition) {
  return nativeContractProblems(definition).length === 0
}

/**
 * Read the native child identity field, preferring `name` over `subagentId`.
 * @param {unknown} definition - captured native definition.
 * @returns {'name' | 'subagentId' | undefined} the recognized field, if any.
 */
export function childIdentityField(definition) {
  const properties = outputProperties(definition)
  return /** @type {'name' | 'subagentId' | undefined} */ (
    KNOWN_CHILD_IDENTITY_FIELDS.find((field) => properties[field] !== undefined)
  )
}

/**
 * Sorted native output property names.
 * @param {unknown} definition - captured native definition.
 * @returns {string[]} output field names.
 */
export function outputPropertyNames(definition) {
  return Object.keys(outputProperties(definition)).sort()
}

/**
 * Describe the native child identity contract for a diagnostic.
 * @param {unknown} definition - captured native definition.
 * @returns {{ field: 'name' | 'subagentId' | undefined, known: string, actual: string[] }} identity facts.
 */
export function childIdentityDiagnostic(definition) {
  return {
    field: childIdentityField(definition),
    known: KNOWN_CHILD_IDENTITY_FIELDS.map((field) => `"${field}"`).join(' and '),
    actual: outputPropertyNames(definition),
  }
}

/**
 * Build the mode-dependent appended description suffix.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} suffix.
 */
export function descriptionSuffix(allowInheritance) {
  return allowInheritance ? DESCRIPTION_SUFFIX_ON : DESCRIPTION_SUFFIX_OFF
}

/**
 * The plugin-owned description for a mode.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} description.
 */
export function pluginDescription(allowInheritance) {
  return `${PLUGIN_PREAMBLE} ${descriptionSuffix(allowInheritance)}`
}

/**
 * Whether a captured definition is the native discovery tool.
 * @param {unknown} definition - definition visible above the Agent scope.
 * @returns {boolean} whether the definition can be replaced.
 */
export function isNativeDiscoveryDefinition(definition) {
  if (definition === null || typeof definition !== 'object') return false
  const tool = /** @type {any} */ (definition)
  return (
    tool.name === 'list_subagent_models' &&
    tool.parameters !== null &&
    typeof tool.parameters === 'object' &&
    tool.output !== null &&
    typeof tool.output === 'object' &&
    tool.output.schema?.type === 'string' &&
    typeof tool.output.render === 'function'
  )
}

/**
 * Clone native parameters without the raw route fields and add required effort.
 * @param {any} nativeParameters - captured native parameter schema.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {any} mask parameter schema.
 */
export function maskParameters(nativeParameters, allowInheritance) {
  const parameters = structuredClone(nativeParameters)
  const properties = parameters.properties ?? {}
  for (const name of MODEL_FIELDS) delete properties[name]
  properties.effort = {
    type: 'string',
    enum: allowInheritance ? ['normal', 'high', 'inherit'] : ['normal', 'high'],
    description: allowInheritance ? EFFORT_DESCRIPTION_ON : EFFORT_DESCRIPTION_OFF,
  }
  parameters.properties = properties
  const required = Array.isArray(parameters.required)
    ? parameters.required.filter((name) => Object.hasOwn(properties, name))
    : []
  parameters.required = [...new Set([...required, 'effort'])]
  return parameters
}

/**
 * The actionable missing-effort violation.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} violation text.
 */
export function missingEffortViolation(allowInheritance) {
  return allowInheritance
    ? '`effort` is required; choose `normal`, `high`, or `inherit`'
    : '`effort` is required; choose `normal` or `high`'
}

/**
 * Whether text names one of the route fields the mask removes.
 * @param {unknown} text - candidate text.
 * @returns {boolean} whether a removed field name appears.
 */
export function mentionsRemovedRouteField(text) {
  return typeof text === 'string' && REMOVED_ROUTE_FIELD.test(text)
}

/**
 * Whether one native sentence belongs in the masked description.
 * Route-field sentences are always removed. Omission wording is removed in
 * both modes; inheritance wording is removed when inheritance is disabled so
 * the OFF-mode description cannot mention it.
 * @param {string} sentence - candidate sentence.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {boolean} whether the sentence is forbidden.
 */
function isForbiddenDescriptionSentence(sentence, allowInheritance) {
  if (REMOVED_ROUTE_FIELD.test(sentence)) return true
  if (/\bomission\b/i.test(sentence) || /omit\s+`effort`/i.test(sentence)) return true
  return !allowInheritance && /inherit/i.test(sentence)
}

/**
 * Drop sentences that name a removed route field or stale inheritance/omission
 * copy.
 * @param {string} text - candidate description text.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} text without forbidden sentences.
 */
function withoutRouteSentences(text, allowInheritance) {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !isForbiddenDescriptionSentence(sentence, allowInheritance))
    .join(' ')
    .trim()
}

/**
 * Build the mask description from the captured native wording.
 * @param {string} nativeDescription - captured native description.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} tier-oriented description.
 */
export function maskDescription(nativeDescription, allowInheritance) {
  if (typeof nativeDescription !== 'string' || nativeDescription.trim().length === 0) {
    return pluginDescription(allowInheritance)
  }
  const suffix = descriptionSuffix(allowInheritance)
  const base = withoutRouteSentences(nativeDescription, allowInheritance)
  if (base.length === 0) return pluginDescription(allowInheritance)
  const sentenceBase = /[.!?]$/.test(base) ? base : `${base}.`
  const candidate = `${sentenceBase} ${suffix}`
  if (
    REMOVED_ROUTE_FIELD.test(candidate) ||
    /\bomission\b/i.test(candidate) ||
    /omit\s+`effort`/i.test(candidate) ||
    (!allowInheritance && /inherit/i.test(candidate))
  ) {
    return pluginDescription(allowInheritance)
  }
  return candidate
}

/**
 * Copy only the native non-model arguments the model supplied.
 * @param {Record<string, unknown>} args - mask arguments.
 * @param {any} nativeProperties - captured native parameter properties.
 * @returns {Record<string, unknown>} arguments for the captured native execution.
 */
export function nativeArguments(args, nativeProperties) {
  /** @type {Record<string, unknown>} */
  const result = {}
  for (const name of Object.keys(nativeProperties ?? {})) {
    if (MODEL_FIELDS.has(name) || name === 'effort') continue
    if (args[name] !== undefined) result[name] = args[name]
  }
  return result
}

/**
 * Append text to a successful rendered result.
 * @param {readonly any[]} content - native rendered content.
 * @param {string} text - suffix to append.
 * @returns {any[]} cloned content with one appended text block.
 */
function appendText(content, text) {
  const clone = content.map((block) => ({ ...block }))
  clone.push({ type: 'text', text })
  return clone
}

/**
 * Build the Agent-scoped `subagent` mask.
 * @param {any} native - captured native definition.
 * @param {() => Record<string, unknown> | undefined} getConfig - live plugin configuration reader.
 * @param {boolean} allowInheritance - mode the schema is built for.
 * @param {() => boolean} hasDefaultRoute - whether the Host default route replaces parent inheritance.
 * @returns {any} registry-ready mask definition.
 */
export function createMaskDefinition(native, getConfig, allowInheritance, hasDefaultRoute) {
  if (typeof hasDefaultRoute !== 'function') {
    throw new TypeError('createMaskDefinition requires a default-route reader')
  }
  /** @type {WeakMap<object, { effort?: 'normal' | 'high' | 'inherit', warning?: string }>} */
  const executions = new WeakMap()
  const parameters = maskParameters(native.parameters, allowInheritance)
  const identityField = childIdentityField(native)

  const definition = {
    name: native.name,
    description: maskDescription(native.description, allowInheritance),
    parameters,
    output: native.output,
    ...(native.deferLoading === true ? { deferLoading: true } : {}),
    ...(typeof native.timeoutMs === 'number' ? { timeoutMs: native.timeoutMs } : {}),
    ...(typeof native.isConcurrencySafe === 'function'
      ? { isConcurrencySafe: (/** @type {unknown} */ args) => native.isConcurrencySafe(args) }
      : {}),
    async execute(/** @type {any} */ args, /** @type {any} */ exec) {
      if (args.effort === undefined) {
        throw new ToolArgsError([missingEffortViolation(allowInheritance)])
      }
      const violations = validateJsonSchemaValue(parameters, args, '')
      if (violations.length > 0) throw new ToolArgsError(violations)

      const base = nativeArguments(args, native.parameters.properties)
      const selected = args.effort

      if (selected === 'inherit') {
        const value = await native.execute(base, exec)
        executions.set(exec, { effort: 'inherit' })
        return value
      }

      /**
       * Run exactly one Parent fallback for this execution.
       * @param {string} reason - why the tier was not used.
       * @returns {Promise<any>} native activation value.
       */
      const fallback = async (reason) => {
        const value = await native.execute(base, exec)
        const childIdentity =
          identityField === undefined ? undefined : String(value?.[identityField] ?? '')
        executions.set(exec, {
          warning: parentFallbackWarning(selected, reason, childIdentity, hasDefaultRoute()),
        })
        return value
      }

      const route = readTier(getConfig(), selected)
      if (route === undefined) {
        return await fallback(REASON_NOT_CONFIGURED)
      }

      const selectedArgs = {
        ...base,
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort === undefined ? {} : { reasoning_effort: route.reasoningEffort }),
      }

      try {
        const value = await native.execute(selectedArgs, exec)
        executions.set(exec, { effort: selected })
        return value
      } catch (error) {
        if (exec.signal?.aborted === true) throw error
        const reason = classifySelectedFailure(error)
        if (reason === undefined) throw error
        if (exec.signal?.aborted === true) throw error
        return await fallback(reason)
      }
    },
    finalizeContent(/** @type {any} */ exec, /** @type {any} */ result) {
      const state = executions.get(exec)
      if (state === undefined) return undefined
      executions.delete(exec)
      if (result.isError === true) return undefined
      if (state.warning !== undefined) return appendText(result.content, `\n\n${state.warning}`)
      if (state.effort !== undefined) return appendText(result.content, effortSuffix(state.effort))
      return undefined
    },
  }

  return definition
}

/**
 * Build the tier-oriented replacement for `list_subagent_models`.
 * @param {() => Record<string, unknown> | undefined} getConfig - live plugin configuration reader.
 * @param {boolean} allowInheritance - mode the output is built for.
 * @returns {any} registry-ready discovery definition.
 */
export function createDiscoveryDefinition(getConfig, allowInheritance) {
  const definition = {
    name: 'list_subagent_models',
    description: DISCOVERY_DESCRIPTION,
    parameters: { type: 'object', properties: {} },
    output: {
      schema: { type: 'string' },
      render: (/** @type {unknown} */ _args, /** @type {unknown} */ value) => [
        { type: 'text', text: String(value) },
      ],
    },
    execute() {
      return discoveryText(getConfig(), allowInheritance)
    },
  }
  return definition
}

/**
 * Tier-oriented discovery output.
 * @param {Record<string, unknown> | undefined} config - live plugin configuration.
 * @param {boolean} allowInheritance - whether `inherit` is accepted.
 * @returns {string} discovery text.
 */
export function discoveryText(config, allowInheritance) {
  const lines = [
    'Effort tiers for `subagent`:',
    `- normal: ${TIER_MEANING.normal}. Status: ${tierStatus(config, 'normal')}.`,
    `- high: ${TIER_MEANING.high}. Status: ${tierStatus(config, 'high')}.`,
  ]
  if (allowInheritance) {
    lines.push(
      '- inherit: starts the child from the parent route unless the Host configures a default child route, only when it must work at your capability. Not an effort tier; not subject to the native allowlist.',
    )
  }
  const resultCopy =
    'Selecting a configured tier uses its route; an unconfigured or unauthorized tier warns and starts the child on the fallback route (the parent route, or the Host default route when configured) instead.'
  lines.push(
    allowInheritance
      ? `\`effort\` is required; a call without it is rejected before a child starts. ${resultCopy}`
      : `\`effort\` is required; a call without it is rejected before a child starts. Parent route inheritance is disabled by this plugin's setting, so only \`normal\` and \`high\` are accepted. ${resultCopy}`,
  )
  lines.push(
    "Tier selection never adds Subagent authorization. Configure both tiers on this plugin's Configure page under Plugins; the native authorization setting is read at each delegation, so a change applies to the next call in every Session.",
  )
  return lines.join('\n')
}

/**
 * Build the prompt contributions that disappear when the native tool is
 * shadowed: the generic parallel-delegation paragraph and the depth notice.
 *
 * @param {any} ctx - plugin context.
 * @param {any} maskDefinition - this Agent's mask definition.
 * @returns {{ section: any, context: any }} prompt registrations.
 */
export function createPromptContributions(ctx, maskDefinition) {
  const sectionOrder = (() => {
    try {
      return ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT')
    } catch {
      return 2800
    }
  })()
  const contextOrder = (() => {
    try {
      return ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION')
    } catch {
      return 120
    }
  })()

  const section = {
    name: 'tool:subagent',
    order: sectionOrder,
    text: (/** @type {any} */ context) => {
      if (context.scope === undefined) return ''
      if (ctx.tools.get('subagent', context.scope) !== maskDefinition) return ''
      const names = ['subagent']
      if (ctx.tools.get('subagent_fork', context.scope) !== undefined) names.push('subagent_fork')
      const subagents = ctx.get('subagents')
      return promptSectionText(names, subagents?.maxActiveSubagents)
    },
  }

  const context = {
    name: 'tool:subagent:depth',
    order: contextOrder,
    text: (/** @type {any} */ assembly) => {
      if (assembly.agent === undefined || assembly.scope === undefined) return ''
      if (ctx.tools.get('subagent', assembly.scope) !== maskDefinition) return ''
      const subagents = ctx.get('subagents')
      if (subagents === undefined) return ''
      try {
        const maxDepth = subagents.resolveMaxDepth()
        if (maxDepth === undefined) return ''
        const depth = delegationDepthOf(assembly.agent)
        if (!(depth >= maxDepth)) return ''
        return `Delegation depth for \`subagent\`: current ${depth}, maximum ${maxDepth}, remaining levels 0. Do not call \`subagent\` at this depth; carry out the work directly.`
      } catch {
        return ''
      }
    },
  }

  return { section, context }
}
