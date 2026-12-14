/**
 * End-to-end user seam for the live inheritance switch: save it through the
 * real Configure page and observe the next-step model-facing schema and tool
 * behavior on every live Agent in the same Host.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import {
  createDisposableRun,
  digest,
  dismissOnboarding,
  domClick,
  freePort,
  initializeProfile,
  installBundle,
  profilePatch,
  startWeb,
  stopProcess,
  waitForText,
  writeEvidence,
} from '../helpers/e2e.js'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const providerBundle = resolve(repoRoot, 'test/e2e/fixtures/provider-bundle')
const seederBundle = resolve(repoRoot, 'test/e2e/fixtures/session-seeder')
const enabled = process.env.DSH_E2E === '1'

/** Poll one inspect artifact until it exists. */
async function waitForArtifact(path, timeout = 120_000) {
  const deadline = Date.now() + timeout
  let lastError
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      try {
        const artifact = JSON.parse(readFileSync(path, 'utf8'))
        if (artifact.error !== undefined) throw new Error(`inspect seeder failed: ${artifact.error}`)
        return artifact
      } catch (error) {
        if (error instanceof SyntaxError) lastError = error
        else throw error
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`inspect artifact ${path} did not appear: ${String(lastError ?? '')}`)
}

/** Open the plugin Configure page. */
async function openConfigure(page) {
  await domClick(page.getByRole('button', { name: 'Plugins' }))
  await page.waitForTimeout(1200)
  await domClick(page.getByRole('button', { name: 'Submodel router' }))
  await page.waitForTimeout(1000)
  await waitForText(page, 'dsh-submodelrouter')
  await domClick(page.getByRole('button', { name: 'Configure Submodel router' }))
  await waitForText(page, 'Subagent model authorization is enabled.')
  await waitForText(page, 'Native settings: Plugins → Subagent')
}

/** Save from the Configure page and wait for the visible result. */
async function savePage(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).last().click()
  await waitForText(page, 'Saved.')
}

test(
  'the real Configure save rebuilds every live Agent for the next step in both modes',
  { skip: enabled ? false : 'set DSH_E2E=1 and install Playwright Chromium to run the browser end-to-end suite', timeout: 300_000 },
  async () => {
    const run = createDisposableRun({ repoRoot, label: 'web-live-switch' })
    let server
    let browser
    const evidence = { runId: run.runId, startedAt: new Date().toISOString(), steps: [], cleanup: 'pending' }
    try {
      evidence.dshVersion = initializeProfile(run)
      installBundle(run, repoRoot)
      installBundle(run, providerBundle)
      installBundle(run, seederBundle)
      const trigger = resolve(run.root, 'inspect.trigger')
      const artifacts = {
        on: resolve(run.root, 'inspect-on.json'),
        off: resolve(run.root, 'inspect-off.json'),
        onAgain: resolve(run.root, 'inspect-on-again.json'),
      }
      Object.assign(run.env, {
        SMR_E2E_MODE: 'inspect',
        SMR_E2E_ARTIFACT: resolve(run.root, 'inspect-error.json'),
        SMR_E2E_TRIGGER: trigger,
        SMR_E2E_WORKDIR: resolve(run.root, 'workspace'),
      })
      const dumped = run.dsh(['--profile', 'web', '--dump-config'])
      assert.equal(dumped.status, 0, dumped.stderr)
      const subagentRow = dumped.stdout.match(
        /- id: tool-subagent\n\s+name: '@deepseek-ai\/dsh-tool-subagent'\n\s+config:\n\s+provider: spawn\n\s+toolName: subagent\n\s+modelSelection: true\n\s+modelDiscovery: true/,
      )
      assert.ok(subagentRow)
      assert.doesNotMatch(subagentRow[0], /agentOptions/)
      evidence.dumpDigest = digest(dumped.stdout)

      server = await startWeb(run, await freePort())
      evidence.web = { port: Number(new URL(server.url).port), pid: server.pid }
      const { chromium } = await import('playwright')
      browser = await chromium.launch({ headless: true })
      const page = await browser.newPage()
      const pageErrors = []
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.waitForTimeout(2500)
      await dismissOnboarding(page)

      writeFileSync(trigger, artifacts.on)
      const on = await waitForArtifact(artifacts.on)
      assert.equal(on.mode, 'inspect')
      assert.equal(on.snapshots.length, 2)
      for (const snapshot of on.snapshots) {
        assert.deepEqual(snapshot.enum, ['normal', 'high', 'inherit'])
        assert.ok(snapshot.required.includes('effort'))
        assert.match(snapshot.description, /only when the child must work at your capability/)
        assert.match(snapshot.discoveryText, /- inherit:/)
        assert.match(snapshot.missing.error, /choose `normal`, `high`, or `inherit`/)
        assert.equal(snapshot.inherit.isError, false)
        assert.match(snapshot.inherit.text, /\(effort: inherit\)$/)
        assert.equal(snapshot.visible.filter((name) => name === 'subagent').length, 1)
        assert.equal(snapshot.visible.filter((name) => name === 'list_subagent_models').length, 1)
      }
      const agentIds = on.snapshots.map((snapshot) => snapshot.id)
      evidence.steps.push({ step: 'on-schema-baseline', agentIds, snapshots: on.snapshots.map(sanitize) })

      await openConfigure(page)
      const toggle = page.getByLabel('Allow parent route inheritance')
      assert.equal(await toggle.isChecked(), true)
      await domClick(toggle)
      assert.equal(await toggle.isChecked(), false)
      await savePage(page)
      assert.match(profilePatch(run), /allowInheritance: false/)
      evidence.steps.push({ step: 'switch-saved-off', patchDigest: digest(profilePatch(run)) })

      writeFileSync(trigger, artifacts.off)
      const off = await waitForArtifact(artifacts.off)
      assert.deepEqual(off.snapshots.map((snapshot) => snapshot.id), agentIds)
      for (const snapshot of off.snapshots) {
        assert.deepEqual(snapshot.enum, ['normal', 'high'])
        assert.doesNotMatch(snapshot.description, /inherit/)
        assert.match(snapshot.discoveryText, /Parent route inheritance is disabled/)
        assert.doesNotMatch(snapshot.discoveryText, /- inherit:/)
        assert.match(snapshot.missing.error, /choose `normal` or `high`/)
        assert.equal(snapshot.inherit.isError, true)
        assert.match(snapshot.inherit.error, /must be one of \["normal","high"\]/)
        assert.equal(snapshot.visible.filter((name) => name === 'subagent').length, 1)
        assert.equal(snapshot.visible.filter((name) => name === 'list_subagent_models').length, 1)
      }
      evidence.steps.push({ step: 'off-schema-next-step', agentIds: off.snapshots.map((snapshot) => snapshot.id) })

      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(2500)
      await dismissOnboarding(page)
      await openConfigure(page)
      assert.equal(await page.getByLabel('Allow parent route inheritance').isChecked(), false)
      await domClick(page.getByLabel('Allow parent route inheritance'))
      await savePage(page)
      evidence.steps.push({ step: 'switch-saved-on-again', patchDigest: digest(profilePatch(run)) })

      writeFileSync(trigger, artifacts.onAgain)
      const onAgain = await waitForArtifact(artifacts.onAgain)
      assert.deepEqual(onAgain.snapshots.map((snapshot) => snapshot.id), agentIds)
      for (const snapshot of onAgain.snapshots) {
        assert.deepEqual(snapshot.enum, ['normal', 'high', 'inherit'])
        assert.match(snapshot.description, /only when the child must work at your capability/)
        assert.match(snapshot.discoveryText, /- inherit:/)
        assert.equal(snapshot.visible.filter((name) => name === 'subagent').length, 1)
        assert.equal(snapshot.visible.filter((name) => name === 'list_subagent_models').length, 1)
      }
      evidence.steps.push({ step: 'on-schema-restored', agentIds: onAgain.snapshots.map((snapshot) => snapshot.id) })
      assert.deepEqual(pageErrors, [])
    } finally {
      await stopProcess(server?.process)
      await browser?.close()
      evidence.cleanup = 'complete'
      evidence.finishedAt = new Date().toISOString()
      try {
        writeEvidence(evidence, repoRoot)
        run.cleanup()
      } catch (cleanupError) {
        evidence.cleanup = `failed: ${String(cleanupError)}`
        writeEvidence(evidence, repoRoot)
        throw cleanupError
      }
    }
  },
)

/** Keep only the model-facing facts in the retained evidence. */
function sanitize(snapshot) {
  return {
    id: snapshot.id,
    enum: snapshot.enum,
    required: snapshot.required,
    effortDescription: snapshot.effortDescription,
    descriptionDigest: digest(snapshot.description),
    discoveryDescriptionDigest: digest(snapshot.discoveryDescription),
    visible: snapshot.visible,
    missing: snapshot.missing,
    inherit: snapshot.inherit,
  }
}
