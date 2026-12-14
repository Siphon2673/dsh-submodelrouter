# DSH Submodel Router

Language for the subagent model-routing plugin: two effort tiers plus an optional explicit parent-route inheritance choice.

## Language

**Effort tier**:
A user-configured capability level for a spawned subagent (`normal` or `high`), expressing how much capability to spend rather than a task category or difficulty score. `inherit` is a selection, not a tier. It is distinct from a model's reasoning effort setting.
_Avoid_: Agent type, task type, difficulty level, inherit

**Explicit inherit**:
The required `effort` selection that deliberately starts the child on the parent route, unless a native Default route replaces it. It is not an effort tier, produces no fallback warning, and is available only while parent route inheritance is allowed.
_Avoid_: Omission, default effort, fallback

**Parent route inheritance**:
The plugin setting that decides whether `effort` accepts `inherit`. When it is off, the model may select only effort tiers.
_Avoid_: Model inheritance, same-model mode, omission

**Parent route**:
The provider and model in effect for the delegating agent, used as the child's baseline for Explicit inherit and Parent fallback unless a native Default route replaces it.
_Avoid_: Main model, default model

**Parent fallback**:
Reporting that a selected effort tier cannot be used and continuing the delegation on the parent route, or on the native Default route when one is configured, instead of aborting the call. It always warns, unlike Explicit inherit.
_Avoid_: Silent fallback, error fallback, omission

**Default route**:
The optional native `defaultModel` the Host uses for a delegation that names no route, in place of parent inheritance. When configured and no provider or tool route default takes precedence, it is the route Explicit inherit and Parent fallback use.
_Avoid_: Parent route, fallback route

**Child identity**:
The identifier a native delegation reports for a started child: `name` on DSH `0.2.2-rc.2` and later, `subagentId` on `0.2.2-rc.1`. The native receipt renders it, and Parent-fallback warnings use it when the adapter recognizes the field.
_Avoid_: Child ID, subagent ID

**Native allowlist**:
The user-controlled list of provider/model routes that may be explicitly selected for subagents, read from the live Host model-selection setting at each delegation since DSH `0.3.0-rc.1`. It does not govern pure parent inheritance or enumerate reasoning efforts.
_Avoid_: Model catalog, installed model list

**Reasoning effort**:
A model-specific thinking level optionally stored within an effort-tier configuration. It is not the effort tier itself.
_Avoid_: Effort tier, capability tier
