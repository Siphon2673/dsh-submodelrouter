import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const packageJson = JSON.parse(readFileSync(`${root}package.json`, 'utf8'))
const patch = readFileSync(`${root}cordis.patch.yml`, 'utf8')
const readme = readFileSync(`${root}README.md`, 'utf8')
const readmeZh = readFileSync(`${root}README.zh.md`, 'utf8')
const client = readFileSync(`${root}client.js`, 'utf8')
const DSH_VERSION = packageJson.devDependencies?.['@deepseek-ai/dsh-agent']

test('the manifest declares a dual-face bundle without a DSH version gate', () => {
  assert.equal(packageJson.name, 'dsh-submodelrouter')
  assert.equal(packageJson.version, '0.3.0')
  assert.equal(packageJson.type, 'module')
  assert.equal(packageJson.engines?.dsh, undefined)
  assert.equal(packageJson.dsh.manifestVersion, 1)
  assert.deepEqual(packageJson.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(packageJson.dsh.client.platform, 'web')
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-api-remotes'))
  assert.equal(packageJson.exports['.'], './index.js')
  assert.equal(packageJson.exports['./client'], './client.js')
  assert.equal(packageJson.exports['./locale/*.json'], './locale/*.json')
  assert.equal(packageJson.exports['./icon'], './icon.svg')
})

test('genuine DSH runtime peers are ungated and development pins are exact', () => {
  const dshPeers = Object.keys(packageJson.peerDependencies ?? {}).filter(
    (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-'),
  )
  assert.ok(dshPeers.length > 0)
  for (const name of dshPeers) {
    assert.equal(packageJson.peerDependencies[name], '*', name)
    assert.equal(packageJson.devDependencies[name], DSH_VERSION, name)
  }
  assert.equal(packageJson.devDependencies['@deepseek-ai/dsh-tool-subagent'], DSH_VERSION)
  assert.equal(packageJson.devDependencies['@deepseek-ai/dsh-tool-testkit'], DSH_VERSION)
})

test('the bundle patch inserts one uniquely identified row', () => {
  assert.match(patch, /- insert:/)
  assert.match(patch, /id: submodelrouter/)
  assert.match(patch, /name: dsh-submodelrouter/)
})

test('the published files carry both halves and display resources', () => {
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'README.zh.md', 'LICENSE']) {
    assert.ok(packageJson.files.includes(file), file)
    assert.ok(statSync(`${root}${file}`).isFile(), file)
  }
  assert.ok(packageJson.files.includes('lib/*.js'))
  assert.ok(packageJson.files.includes('locale/*.json'))
  assert.match(client, /window\.__ModuleLoader__\.load\(/)
  assert.match(client, /id: 'dsh-submodelrouter'/)
})

test('locale resources carry display metadata in English and Simplified Chinese', () => {
  for (const locale of ['en', 'zh']) {
    const dictionary = JSON.parse(readFileSync(`${root}locale/${locale}.json`, 'utf8'))
    assert.ok(dictionary.meta.title.length > 0)
    assert.ok(dictionary.meta.description.length > 0)
  }
})

test('README declares only the matrix-tested DSH version and records older lines as prose', () => {
  const versions = [...readme.matchAll(/\|\s*`([^`]+)`\s*\|\s*Tested\s*\|/g)].map((match) => match[1])
  assert.equal(typeof DSH_VERSION, 'string')
  assert.deepEqual(versions, [DSH_VERSION])
  assert.equal([...readme.matchAll(/^\|\s*`0\./gm)].length, 1, 'the table must not list an off-matrix version')
  assert.match(readme, /`0\.2\.x` plugin line was verified on DSH `0\.2\.2-rc\.5`/)
  assert.match(readme, /DSH\s+`0\.2\.2-rc\.1` was structurally compatible in that line/)
  assert.doesNotMatch(readme, /### Known incompatible/)
  assert.doesNotMatch(readme, /`0\.2\.2-rc\.2`\s*–\s*`0\.2\.2-rc\.5`/)
  assert.match(readme, /declares no `engines.dsh` and no pinned DSH peer version/i)
  assert.match(readme, /local in-process `spawn`/)
  assert.match(readme, /agentOptions/)
  assert.match(readme, /Parent fallback/)
  assert.match(readme, /Plugin-owned Save|one plugin-owned Save/i)
  assert.match(readme, /Identification is\s+structural/)
  assert.match(readme, /native `\{ kind: 'activation', name \}`/)
  assert.match(readme, /Allow parent route\s+inheritance/)
  assert.match(readme, /allowInheritance/)
  assert.match(readme, /explicit `inherit`/)
  assert.match(readme, /drops `provider`, `model`, and `reasoning_effort`/)
  assert.ok(readmeZh.includes(`| \`${DSH_VERSION}\` | 已测试 |`), 'the Chinese table must name the package pin')
  assert.equal([...readmeZh.matchAll(/^\|\s*`0\./gm)].length, 1, 'the table must not list an off-matrix version')
  assert.match(readmeZh, /`0\.2\.x` 插件线在 DSH `0\.2\.2-rc\.5` 上验证通过/)
  assert.match(readmeZh, /DSH `0\.2\.2-rc\.1` 在该版本线中/)
  assert.doesNotMatch(readmeZh, /### 已知不兼容/)
  assert.doesNotMatch(readmeZh, /`0\.2\.2-rc\.2`\s*–\s*`0\.2\.2-rc\.5`/)
})


test('README model-facing copy is migration-clean and excludes legacy omission language', () => {
  const modelSection = readme.slice(
    readme.indexOf('## What the model sees'),
    readme.indexOf('## Parent fallback'),
  )
  assert.ok(modelSection.length > 0)
  for (const legacy of ['Omit `effort`', 'optional `effort`', 'Default / native inheritance', 'supply `provider` and `model`']) {
    assert.equal(modelSection.includes(legacy), false, `${legacy} in the model-facing README section`)
  }
  assert.doesNotMatch(modelSection, /Omit `effort`|optional `effort`/i)
  assert.match(modelSection, /`effort` is required/)
  assert.match(modelSection, /`inherit` is an explicit selection/)
  assert.match(readme, /Rewrite each such call as explicit `inherit`/)
  assert.match(readme, /Old prompts and replayed Session call shapes that relied\s+on the omitted value must be updated/)
  assert.match(readmeZh, /请把这类调用改写成显式 `inherit`/)
})


test('the client locale exposes the inheritance switch and Model default without legacy labels', () => {
  assert.match(client, /inheritanceTitle: 'Allow parent route inheritance'/)
  assert.match(client, /allowInheritance: value\?\.allowInheritance !== false/)
  assert.match(client, /When off, effort accepts only normal and high/)
  assert.match(client, /inheritanceTitle: '允许继承父路由'/)
  assert.match(client, /关闭后，effort 只接受 normal 和 high/)
  assert.match(client, /effortDefault: 'Model default'/)
  assert.match(client, /effortDefault: '模型默认'/)
  assert.doesNotMatch(client, /Default \/ native inheritance|默认 \/ 原生继承/)
})
