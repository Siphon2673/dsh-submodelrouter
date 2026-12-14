# dsh-submodelrouter

Two effort tiers for DSH subagent delegation. The main agent must choose
`effort: normal | high` (or the explicit `inherit` selection when allowed)
instead of filling in raw provider, model, and reasoning effort fields; you
configure which route each tier spends.

The plugin is a standard dual-face DSH bundle: a Host adapter that masks the
native `subagent` tool and a Web Configure page. It does not modify native DSH
packages, the native Subagent settings page, presets, or the main-composer model
selector. It reads the native Subagent allowlist and never changes it.

## What the model sees

- `subagent` keeps its native delegation parameters (`description`, `name`
  when the native tool exposes it, `prompt`, plus `agent_preset` when exposed)
  and drops `provider`, `model`, and `reasoning_effort`.
- `effort` is required. Any call without it fails argument validation before
  the native execution runs. With the inheritance switch on, the accepted
  values are `normal`, `high`, and `inherit`; with it off, only `normal` and
  `high` are accepted, and no `inherit` copy appears in the schema or
  description.
- `normal` is for routine, checkable, or cheap-to-redo work; `high` is for work
  whose result is directly trusted or whose errors are expensive. The semantics
  describe how much capability to spend, not a task category.
- `inherit` is an explicit selection, not a third effort tier. It starts the
  child from the parent route unless the Host configures a default child route,
  produces no warning, is not checked against the Native allowlist, and is
  available only while parent route inheritance is allowed. Use it only when
  the child must work at the parent's capability.
- The masked description keeps the native delegation preamble except for
  sentences naming the removed route fields, then appends a required-effort
  suffix for the current mode. It does not explain Parent fallback.
- `list_subagent_models` is replaced with tier-only discovery: tier meanings,
  configured/not-configured status, the required-selection rule, and repair
  guidance. It follows the current mode, returns no raw routes, and makes no
  claim that a route is authorized.
- The native generic delegation/depth guidance is restored while the mask is
  active. No additional tier-routing reminder is added, and `subagent_fork` and
  workflow children keep their native behavior.

## Parent fallback

A configured tier is used only when native delegation accepts it. The plugin
falls back to one call on the parent route (or the native Default route when
configured), with a visible warning, for:

- a tier that is not configured;
- the native typed model-selection rejection (`SubagentError` code
  `MODEL_ROUTE_NOT_ALLOWED`) for the selected route. DSH `0.3.0-rc.1` reads the
  live Host setting on every call; the plugin classifies the typed rejection,
  never its message text;
- an unsupported reasoning effort, unregistered provider, or unknown model on
  the reviewed adapters (the typed `NO_ADAPTER` case included).

Parent fallback applies in both modes. Turning inheritance off removes the
`inherit` selection; it does not turn an unconfigured or unauthorized tier
into a hard failure.

The parent call runs once, outside the selected call's retry path. Cancellation,
depth/capacity, provider-generation changes, startup/admission/catalog failures,
output failures, malformed arguments, and unknown errors are rethrown without a
fallback. A failing fallback propagates unchanged; the plugin never attempts a
second child. Explicit results contain `(effort: normal|high|inherit)`; fallback
results contain the warning and a parent-route or native-default-route
statement. The canonical result
value is the native `{ kind: 'activation', name }`. The warning names the child
when the native identity field is recognized, and says `the subagent` when it
is not; the native `started subagent <name>` line always identifies it.

Fallback cannot prove that no child exists for arbitrary startup errors, so it
is deliberately limited to the reviewed pre-creation failures above. In the
rare transient LLM-adapter-absence case the accepted outcome is one warned
parent-route child, never a duplicate child.

## Setup

Install the bundle through the standard plugin flow, then enable its row in
**Plugins**:

```sh
dsh plugin --profile web add /absolute/path/to/dsh-submodelrouter
```

Use a registry spec instead of a path when installing a published build. The
running Plugin Manager offers the same installation and row switches.

Configure two pages:

1. **Plugins → Subagent → Model selection**: enable native authorization and
   add the routes subagents may use.
2. **Plugins → Submodel router → Configure**: use the "Allow parent route
   inheritance" switch, then choose a provider, model, and optional reasoning
   effort for Normal and High. Only currently authorized routes are offered.

The switch defaults to on, including for a profile that has no saved
`allowInheritance` key. One plugin-owned Save persists the switch and both
tiers. A tier with only one half of a route blocks Save until it is completed
or cleared. Changing a model resets its effort to the "Model default" choice,
which stores no effort field; models without advertised efforts show no effort
menu. Leaving the page discards an unsaved draft, a stale revision is reported
instead of overwriting newer values, and the plugin never writes the native
authorization namespace. Saved routes that later become unauthorized or
unavailable, and saved efforts that become unsupported, remain visible and
repairable.

Native Subagent authorization is read at each delegation, so a change applies to
the next call in every Session, including existing ones. Tier-mapping edits
apply to the next delegation too; a route the current setting does not
authorize follows Parent fallback. A switch change
rebuilds every live Agent's model-facing schema and discovery from the next
step, without a restart or duplicate registrations. An already-emitted,
unstarted call in the current step may fail with the runtime's unknown-tool
error and recovers on the next step. Already-created children keep the route
they started with.

## Upgrade from 0.1.x

Earlier releases allowed a call to leave out `effort` and inherit the parent
route implicitly. That shape is now an argument error, deliberately: every
delegation must state its intent. Rewrite each such call as explicit `inherit`
(while the inheritance switch is on), or choose `normal` or `high`. Saved tier
mappings are retained; a profile without the new switch key resolves to
inheritance allowed. Old prompts and replayed Session call shapes that relied
on the omitted value must be updated the same way.

## Disable and uninstall

Disabling the row or bundle removes the mask, discovery replacement, plugin
prompts, listeners, and the Configure page; the native `subagent` tool and its
prompt return through their normal mechanisms. Re-enabling does not create
duplicate registrations. Uninstalling leaves saved configuration in the profile
so reinstalling the same row id can recover it; the plugin does not delete
configuration or Sessions.

Parent and child Sessions created while the plugin was installed use only
native execution and core Session records, so their history remains restorable
after uninstall. Where the environment lacks live profile recomposition, restart
the profile after install, uninstall, or enablement changes.

## Scope and support boundary

- v1 supports the shipped standard Web profile's local in-process `spawn`
  `subagent` row with native model selection enabled. That shipped standard
  preset `subagent` surface is the plugin's intentional mask target; its
  model-facing schema changes as documented above. `subagent_fork`, workflow
  children, and their model-selection behavior are unchanged.
- An external-provider `subagent` row is out of scope. Identification is
  structural: the plugin adapts a row only when the captured definition is
  named `subagent`, has a non-empty description, exposes `description`,
  `prompt`, `provider`, `model`, and `reasoning_effort`, has an `output.render`
  function, and declares `kind: 'activation'`. It cannot prove row provenance,
  so an external-provider row that exposes the same structure may be adapted;
  that case is outside the v1 guarantee, and a test-only fixture records the
  limitation. A row with a different structure is not adapted: when it is
  already visible at plugin activation, activation fails and the Plugins row
  shows it as not running; otherwise the Host logs one error per detected shape
  and leaves native delegation unchanged. Activation refusal is not retried in
  the background: after fixing the native surface, re-enable the plugin row or
  restart the profile to attempt activation again. A mismatch detected after a
  successful activation is retried on `tools/change` and for new Agents, so it
  self-heals without a restart once the native surface is restored. When the
  native description cannot be safely rewritten, the plugin installs its own
  description and logs one error per detected shape. Model-facing copy is never
  a recognition gate; an unknown child-identity field still routes and only
  degrades the fallback wording.
- The `subagent` row must not configure fixed child `agentOptions` or provider
  route defaults if you rely on the parent-route guarantee for explicit
  `inherit` or Parent fallback. On DSH `0.3.0-rc.1`, a configured native
  `defaultModel` also replaces parent inheritance for a call with no route
  fields, so `inherit` and Parent fallback start on that default route instead.
  This is recorded as an amendment to
  [ADR-0002](docs/adr/0002-required-effort-explicit-inherit.md).
  The standard preset has neither setting; a profile override that adds them is
  outside the v1 guarantee. The fallback warning names the native default route
  when the Host setting provides one, but it cannot see provider or tool route
  defaults that take precedence over it.
- Reasoning effort is a native model capability, not an effort tier. The editor
  lists the selected model's advertised efforts and stores no value for "Model
  default". Changing the route resets the effort.

## DSH compatibility

| DSH version | Verification status |
| --- | --- |
| `0.3.0-rc.1` | Tested |

The manifest declares no `engines.dsh` and no pinned DSH peer version, so an
unverified DSH version is not rejected solely for being unverified. The package
does declare the Host runtime modules it actually imports as `*` peers and pins
the same packages in `devDependencies` for build/test reproducibility. `*` means
intentionally ungated admission, not universal test coverage: on another DSH
version, available services and API shapes may differ and should be diagnosed
from the actual failure. No version exemption is part of the normal install
path. Do not add a row to the table above unless the full matrix has passed on
that version.

The previous `0.2.x` plugin line was verified on DSH `0.2.2-rc.5`; DSH
`0.2.2-rc.1` was structurally compatible in that line. This `0.3.x` line targets
DSH `0.3`: its browser half calls the `models` Remote namespace, which DSH
`0.2.2` does not provide, and its Host half classifies the typed
`MODEL_ROUTE_NOT_ALLOWED` rejection. Use a `0.2.x` plugin build when staying on
DSH `0.2.2`.

### Upgrade notes for DSH 0.3

- DSH `0.3.0-rc.1` records no per-Session model-selection authorization; the
  native setting is read at each delegation. A Session whose log still carries
  the old policy event follows the current setting, so a route the old log
  recorded but the current setting does not authorize follows Parent fallback.
- The plugin requires the native `subagent` row to expose `provider`, `model`,
  and `reasoning_effort` (the Web and Desktop standard preset enables model
  selection). A preset with model selection disabled keeps native delegation
  and is reported as an unreviewed structure.
- A DSH profile upgrade can drop a third-party bundle from
  `dsh.profile.bundles` while keeping the dependency and the configuration
  patch. If Plugin Manager lists `dsh-submodelrouter` as installed but disabled,
  enable it again; the existing `submodelrouter` patch row then applies to the
  inserted bundle row.

## Development

The Host adapter is plain ESM JavaScript. The browser half is a hand-authored
lazy-CJS module factory, so no build step is required for a local install.

```sh
npm install
npm run typecheck
npm test
```

The complete matrix runs against DSH `0.3.0-rc.1`; `0.2.2-rc.1` is retained only
as a unit fixture for the previous result shape. The e2e helper verifies that the
`dsh` binary reports the version pinned by `package.json` before it creates a
disposable profile. The browser end-to-end suite is opt-in because it needs
Playwright's Chromium:

```sh
npx playwright install --with-deps chromium
DSH_E2E=1 npm test
```

It creates its disposable `DSH_HOME` and Web profile under `.scratch/e2e-runs`,
stores only sanitized evidence under `.scratch/submodelrouter/e2e-evidence`, and
removes the temporary root after success or failure. One suite saves the
inheritance switch through the real Configure page and observes the next-step
schema, discovery, and tool behavior on two live Agents; another covers install,
Configure, disable/re-enable, uninstall, and Session restore; a third drives an
unauthorized tier through the linked profile and asserts one parent-route Parent
fallback. Each evidence record carries the verified `dsh` version.

Tests use the real DSH tool runtime with a scripted LLM adapter, a production
AgentLoop, and real Sessions. The end-to-end suite creates a disposable
`DSH_HOME` and Web profile, installs the bundle, exercises the Configure page
and lifecycle, and removes the temporary root on both success and failure. It
never uses or modifies the user's current DSH home or profile.
