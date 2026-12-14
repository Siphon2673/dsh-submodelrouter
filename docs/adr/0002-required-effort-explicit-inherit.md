# Make `effort` required and put parent-route inheritance behind a setting

Status: accepted

`dsh-submodelrouter` first exposed `effort` as optional, with omission meaning native parent-route inheritance. That made omission the path of least resistance: a real `cordis`-preset session omitted `effort` on all four delegations, and the 20-scenario selection eval re-run on the shipped copy produced 10/20 omissions for `deepseek-v4.1-flash` under a natural (non-forced) framing, while `k3.1-pro` chose a tier 20/20. The user decided that every delegation must state an intent, and that parent-route inheritance becomes an explicit `inherit` value behind a plugin setting (`allowInheritance`, default on) rather than an implicit default.

Decision: `effort` is required in the model-facing schema. With `allowInheritance` on, the enum is `normal | high | inherit` in that order; with it off, the enum is `normal | high`, and neither the enum nor the tool description mentions inheritance. `inherit` is a selection, not an effort tier: it starts the child on the parent route, renders `(effort: inherit)`, produces no warning, and is not checked against the native allowlist. Parent fallback remains the warned exception path for an unconfigured, unauthorized, or unsupported selected tier even when inheritance is disabled; it is not a selectable option, and the tool description no longer documents it — the result warning and the discovery tool carry that explanation. The setting is a top-level volatile boolean saved by the existing Configure page. Because it changes the model-facing schema, each live Agent's mask is rebuilt on `loader/volatile-update` immediately, so the change applies from the next step.

Considered options:

- Keep `effort` optional (rejected: silent omission was the observed failure, and savings then depend on the model opting in).
- Make `effort` required and remove inheritance entirely (rejected: drops same-capability delegation and changes native behavior for users who rely on the parent route).
- Keep one static three-value schema and reject `inherit` at execution when the setting is off (rejected: cannot produce the requested two-value schema and copy, and would ship contradictory model-facing copy).
- Apply the setting when the Agent is idle (rejected for v1: per-Agent queueing plus a pending UI state for a rare, explicit user action; immediate application is predictable and the documented `UNKNOWN_TOOL` window is accepted).

Consequences:

- The model-facing contract changes: omission is now an argument error, the description is mode-dependent, and "omission = inherit" disappears from copy, README, discovery, and tests.
- Two schema/copy modes double the string and acceptance matrix; the setting must be volatile to be writable through configForms.
- A save applies immediately and can invalidate an already-emitted, unstarted `subagent` call in the current step; the next step sees the new schema.
- The Change Spec's stories 20–22 and 25, decisions 8/9/18, README, glossary, and model-facing canaries must be revised.

## Amendment: DSH 0.3 `defaultModel`

Status: accepted 2026-12-14.

DSH `0.3.0-rc.1` adds a Host `defaultModel` route that replaces parent inheritance for a delegation carrying no route fields. When a profile sets it, explicit `inherit` and Parent fallback start on that default route, not on the parent route, so the parent-route guarantee in the decision above holds only where `defaultModel` is unset (the standard preset sets none). The plugin cannot force the parent route without sending an explicit route, which the native allowlist would then validate and which would change both documented selections; it records the limitation instead of overriding it. See the DSH 0.3 upgrade notes in `README.md`.
