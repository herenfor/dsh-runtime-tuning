import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { optionalSchema, tryHostImport } from '../plugins/host-modules.mjs'
import { generate } from '../plugins/chat-answer-fix.mjs'

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-host-resilience-'))
after(() => rmSync(tempRoot, { recursive: true, force: true }))

test('tryHostImport and optionalSchema return undefined instead of throwing when host package is missing', async () => {
  const missingAnchor = join(tempRoot, 'nowhere', 'dsh.js')
  let captured
  const mod = await tryHostImport('nonexistent-dsh-package-023', missingAnchor, (err) => { captured = err })
  assert.equal(mod, undefined)
  assert.ok(captured instanceof Error)

  const schema = await optionalSchema((z) => z.object({ enabled: z.boolean() }), missingAnchor)
  assert.equal(schema, undefined)
})

test('chat-answer-fix generate() returns readOnly fallback instead of throwing when outDir cannot be written', () => {
  const officialDir = join(tempRoot, 'official-ui-chat')
  mkdirSync(join(officialDir, 'lib'), { recursive: true })
  writeFileSync(join(officialDir, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-client-ui-chat',
    version: '0.2.3-alpha.1',
    exports: { '.': './lib/index.js', './client': './lib/client.js' },
  }))
  writeFileSync(join(officialDir, 'lib/index.js'), 'export function apply() {}\n')
  writeFileSync(join(officialDir, 'lib/client.js'), 'export const placeholder = 1\n')

  // Point outDir at a file path so writing inside it fails cross-platform (Linux, macOS, Windows, root).
  const notADir = join(tempRoot, 'not-a-directory')
  writeFileSync(notADir, 'readonly-blocker')

  const result = generate(officialDir, notADir)
  assert.equal(result.readOnly, true)
  assert.equal(result.patched, false)
  assert.equal(result.version, '0.2.3-alpha.1')
  assert.equal(result.officialIndex, join(officialDir, 'lib/index.js'))
})

test('all configurable bundle sub-plugins expose schemastery Config with defaults when running on a DSH host', async (t) => {
  const host = [
    process.env.DSH_BIN,
    join(homedir(), '.local/bin/dsh'),
    join(homedir(), '.local/share/dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js'),
  ].find((p) => p && existsSync(p))
  if (!host) return t.skip('no local DSH host installed')

  const modules = [
    'plugins/wait-guard.mjs',
    'plugins/ask-nonblocking.mjs',
    'plugins/secret-guard.mjs',
    'plugins/secret-files.mjs',
    'plugins/session-tmp.mjs',
    'plugins/fs-view.mjs',
    'plugins/net-log.mjs',
    'plugins/stream-stall.mjs',
    'plugins/responses-text-recovery.mjs',
    'plugins/todo-reminder.mjs',
    'plugins/progress-note.mjs',
    'plugins/approval-info.mjs',
    'ui-sidebar-open/index.mjs',
    'ui-sidebar-pinned/index.mjs',
    'ui-conversation-find/index.mjs',
    'ui-worktree/index.mjs',
    'ui-worktree-manage/index.mjs',
  ]
  const prevArgv1 = process.argv[1]
  process.argv[1] = host
  try {
    for (const rel of modules) {
      const mod = await import(`${pathToFileURL(join(process.cwd(), rel)).href}?schemaCheck=1`)
      assert.ok(mod.Config, `${rel} should export Config`)
      assert.equal(mod.Config.type, 'object', `${rel} Config should be an object schema`)
      const defaults = mod.Config({})
      assert.equal(typeof defaults, 'object', `${rel} Config({}) should produce defaults object`)
      for (const [field, fieldSchema] of Object.entries(mod.Config.dict ?? {})) {
        assert.ok(fieldSchema?.meta?.description, `${rel} Config.${field} should have description`)
      }
    }
  } finally {
    process.argv[1] = prevArgv1
  }
})
