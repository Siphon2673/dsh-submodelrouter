/**
 * Real linked-profile regression for the Parent-fallback seam.
 *
 * Installs this checkout as a `link:` bundle, authorizes only `child-model`,
 * configures `high` to the unauthorized `high-model`, and lets the scripted
 * provider request `effort: high` through the real Host tool runtime. The
 * plugin must classify the native `SubagentError` and start one parent-route
 * child with the visible warning; this is the path the linked profile's
 * runtime module resolution makes easy to break.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createDisposableRun,
  freePort,
  initializeProfile,
  installBundle,
  startWeb,
  stopProcess,
  writeEvidence,
} from '../helpers/e2e.js'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const providerBundle = resolve(repoRoot, 'test/e2e/fixtures/provider-bundle')
const seederBundle = resolve(repoRoot, 'test/e2e/fixtures/session-seeder')
const enabled = process.env.DSH_E2E === '1'

test(
  'a linked profile falls back to the parent route for an unauthorized tier',
  { skip: enabled ? false : 'set DSH_E2E=1 to run the disposable Web lifecycle suite', timeout: 240_000 },
  async () => {
    const run = createDisposableRun({ repoRoot, label: 'fallback' })
    const evidence = {
      runId: run.runId,
      startedAt: new Date().toISOString(),
      steps: [],
      cleanup: 'pending',
    }
    let server
    try {
      evidence.dshVersion = initializeProfile(run)
      installBundle(run, repoRoot)
      installBundle(run, providerBundle)
      installBundle(run, seederBundle)
      const patchPath = resolve(run.profileDir, 'cordis.patch.yml')
      const patch = readFileSync(patchPath, 'utf8')
      const body = patch.replace(/^\s*\[\]\s*$/m, '').trimEnd()
      writeFileSync(
        patchPath,
        `${body}\n- id: subagent-model-selection-settings\n  config:\n    enabled: true\n    allowedModels:\n      - provider: scripted\n        model: child-model\n- id: submodelrouter\n  config:\n    high:\n      provider: scripted\n      model: high-model\n`,
      )
      const workdir = resolve(run.root, 'work')
      mkdirSync(workdir, { recursive: true })
      const artifact = resolve(run.root, 'artifact.json')
      const trigger = resolve(run.root, 'trigger')
      Object.assign(run.env, {
        SMR_E2E_MODE: 'create',
        SMR_E2E_WORKDIR: workdir,
        SMR_E2E_ARTIFACT: artifact,
        SMR_E2E_TRIGGER: trigger,
      })
      server = await startWeb(run, await freePort())
      writeFileSync(trigger, 'create')
      const deadline = Date.now() + 120_000
      while (Date.now() < deadline && !existsSync(artifact)) {
        await new Promise((resolveWait) => setTimeout(resolveWait, 200))
      }
      assert.ok(existsSync(artifact), 'the seeder wrote no artifact')
      const created = JSON.parse(readFileSync(artifact, 'utf8'))
      assert.equal(created.error, undefined, created.error)
      assert.notEqual(created.result?.isError, true, created.result?.text)
      assert.match(created.result?.text ?? '', /started on the parent route instead/)
      assert.equal(created.childRequestHeader?.config?.model, 'parent-model')
      evidence.steps.push({
        step: 'linked-profile-parent-fallback',
        result: created.result.text,
        childRoute: created.childRequestHeader.config,
      })
    } finally {
      await stopProcess(server?.process)
      evidence.cleanup = 'complete'
      evidence.finishedAt = new Date().toISOString()
      try {
        writeEvidence(evidence, repoRoot)
      } finally {
        run.cleanup()
      }
    }
  },
)
