import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { bumpVersion, checkVersionConsistency } from '../scripts/bump-version.mjs'

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-bump-test-'))
after(() => rmSync(tempRoot, { recursive: true, force: true }))

test('repository versions and ?v= specifiers are currently consistent', () => {
  const report = checkVersionConsistency()
  assert.deepEqual(report.mismatches, [])
  assert.ok(report.manifests >= 5)
  assert.ok(report.queryCount >= 20)
})

test('bumpVersion updates root, shipped UI manifests, and ?v= specifiers while skipping generated ui-chat manifest', () => {
  const stage = join(tempRoot, 'repo')
  mkdirSync(join(stage, 'plugins'), { recursive: true })
  mkdirSync(join(stage, 'ui-chat'), { recursive: true })
  mkdirSync(join(stage, 'ui-sidebar-pinned'), { recursive: true })

  writeFileSync(join(stage, 'package.json'), JSON.stringify({ name: '@herenfor/dsh-tune', version: '0.2.26' }, null, 2) + '\n')
  writeFileSync(join(stage, 'ui-chat/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-chat', version: '0.2.2-rc.5' }, null, 2) + '\n')
  writeFileSync(join(stage, 'ui-chat/index.mjs'), "import { prepareChatFix } from '../plugins/chat-answer-fix.mjs?v=0.2.26'\n")
  writeFileSync(join(stage, 'ui-sidebar-pinned/package.json'), JSON.stringify({ name: '@herenfor/dsh-tune-sidebar-pinned', version: '0.2.26' }, null, 2) + '\n')
  writeFileSync(join(stage, 'ui-sidebar-pinned/index.mjs'), "import { optionalSchema } from '../plugins/host-modules.mjs?v=0.2.26'\n")
  writeFileSync(join(stage, 'plugins/sample.mjs'), "import { optionalSchema } from './host-modules.mjs?v=0.2.26'\n")

  const dry = bumpVersion(stage, '0.3.0-rc.1', { dryRun: true })
  assert.equal(dry.changed.length, 5)
  assert.equal(JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8')).version, '0.2.26')

  const real = bumpVersion(stage, '0.3.0-rc.1')
  assert.equal(real.changed.length, 5)
  assert.equal(JSON.parse(readFileSync(join(stage, 'package.json'), 'utf8')).version, '0.3.0-rc.1')
  assert.equal(JSON.parse(readFileSync(join(stage, 'ui-sidebar-pinned/package.json'), 'utf8')).version, '0.3.0-rc.1')
  assert.equal(JSON.parse(readFileSync(join(stage, 'ui-chat/package.json'), 'utf8')).version, '0.2.2-rc.5')
  assert.ok(readFileSync(join(stage, 'ui-chat/index.mjs'), 'utf8').includes('?v=0.3.0-rc.1'))
  assert.ok(readFileSync(join(stage, 'plugins/sample.mjs'), 'utf8').includes('?v=0.3.0-rc.1'))

  const afterCheck = checkVersionConsistency(stage)
  assert.deepEqual(afterCheck.mismatches, [])
  assert.equal(afterCheck.expected, '0.3.0-rc.1')
})
