// Verify the actual tarball outside the checkout, including resolution from a host profile.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
import { checkVersionConsistency } from './bump-version.mjs'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const temp = mkdtempSync(join(tmpdir(), 'dsh-tune-package-'))
const npmExecPath = process.env.npm_execpath
const npm = (args) => npmExecPath
  ? execFileSync(process.execPath, [npmExecPath, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' })
try {
  const consistency = checkVersionConsistency(root)
  assert.deepEqual(consistency.mismatches, [], `version drift detected: ${JSON.stringify(consistency.mismatches)}`)
  assert.ok(consistency.queryCount > 0, 'expected versioned ?v= cache-busting specifiers')
  const packRaw = JSON.parse(npm(['pack', '--json', '--pack-destination', temp]))
  const packed = Array.isArray(packRaw) ? packRaw[0] : Object.values(packRaw)[0]
  const names = packed.files.map(f => f.path)
  for (const required of ['package.json', 'cordis.patch.yml', 'plugins/tool-use-prompt.mjs', 'plugins/tuned-preset.mjs', 'plugins/collaborative-preset.mjs', 'plugins/collaboration-prompt.mjs', 'plugins/tool-discovery.mjs', 'plugins/grep-enhanced.mjs', 'plugins/grep-engine.mjs', 'plugins/host-modules.mjs', 'plugins/log.mjs', 'plugins/responses-text-recovery.mjs', 'plugins/sidebar-open.mjs', 'plugins/sidebar-pinned.mjs', 'plugins/worktree-core.mjs', 'plugins/worktree-manage-core.mjs', 'ui-chat/index.mjs', 'ui-sidebar-open/package.json', 'ui-sidebar-open/index.mjs', 'ui-sidebar-open/client.js', 'ui-sidebar-pinned/package.json', 'ui-sidebar-pinned/index.mjs', 'ui-sidebar-pinned/client.js', 'ui-conversation-find/package.json', 'ui-conversation-find/index.mjs', 'ui-conversation-find/client.js', 'ui-worktree/package.json', 'ui-worktree/index.mjs', 'ui-worktree/client.js', 'ui-worktree-manage/package.json', 'ui-worktree-manage/index.mjs', 'ui-worktree-manage/client.js', 'README.md', 'LICENSE']) assert.ok(names.includes(required), required)
  for (const name of names) assert.ok(!/^(?:test|scripts|\.git|\.claude)\/|^ui-chat\/(?:assets\/|client.js$|package.json$)|\.tgz$/.test(name), `unexpected package file: ${name}`)
  npm(['install', '--prefix', temp, '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', '--offline', join(temp, packed.filename)])
  const fromHost = createRequire(join(temp, 'package.json'))
  const pkgFile = fromHost.resolve('@herenfor/dsh-tune/package.json')
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
  assert.equal(pkg.name, '@herenfor/dsh-tune')
  assert.notEqual(pkg.private, true)
  const installed = dirname(pkgFile)
  const patch = readFileSync(join(installed, pkg.dsh.bundle.patch), 'utf8')
  for (const [, relative] of patch.matchAll(/name: (\.\/[^\s]+)/g)) assert.ok(existsSync(join(installed, relative)), relative)
  const [, prompt] = /name: '(@herenfor\/dsh-tune\/plugins\/tool-use-prompt.mjs)'/.exec(patch) ?? []
  assert.ok(prompt, 'preset uses the published package name')
  assert.ok(fromHost.resolve(prompt).startsWith(installed))
  // Import the installed prompt module, then verify its runtime self-reference stays inside this installation.
  const module = await import(pathToFileURL(fromHost.resolve(prompt)).href)
  assert.equal(typeof module.apply, 'function')
  // compaction-effort is opt-in by default (DSH >=0.2.2-rc.5 fixed upstream), so verify the shipped module directly.
  assert.ok(!patch.includes('@herenfor/dsh-tune/plugins/compaction-effort.mjs') || /@deepseek-ai\/dsh-compaction-basic/.test(patch))
  const compaction = '@herenfor/dsh-tune/plugins/compaction-effort.mjs'
  assert.ok(fromHost.resolve(compaction).startsWith(installed))
  const compactionMod = await import(pathToFileURL(fromHost.resolve(compaction)).href)
  assert.equal(typeof compactionMod.createCompactionEffortEngine, 'function')
  const config = module.resolvePresetConfig({
    id: 'tuned',
    plugins: [
      { id: 'tool-use-prompt', name: prompt },
      {
        id: 'compaction',
        name: 'cordis:group',
        group: true,
        config: [{ id: 'compaction-basic', name: compaction }],
      },
    ],
  })
  assert.equal(fileURLToPath(config.plugins[0].name), fromHost.resolve(prompt))
  assert.equal(fileURLToPath(config.plugins[1].config[0].name), fromHost.resolve(compaction))
  const host = [process.env.DSH_BIN, join(homedir(), '.local/bin/dsh'), join(homedir(), '.local/share/dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js')].find((p) => p && existsSync(p))
  if (host) {
    const old = process.argv[1]; process.argv[1] = host
    try {
      const findMod = await import(pathToFileURL(fromHost.resolve('@herenfor/dsh-tune/ui-conversation-find/index.mjs')).href)
      assert.equal(typeof findMod.apply, 'function')
      assert.ok(findMod.Config, 'ui-conversation-find Config schema loaded')
      const pinMod = await import(pathToFileURL(fromHost.resolve('@herenfor/dsh-tune/ui-sidebar-pinned/index.mjs')).href)
      assert.equal(typeof pinMod.apply, 'function')
      assert.ok(pinMod.Config, 'ui-sidebar-pinned Config schema loaded')
      const wtMod = await import(pathToFileURL(fromHost.resolve('@herenfor/dsh-tune/ui-worktree/index.mjs')).href)
      assert.equal(typeof wtMod.apply, 'function')
      assert.ok(wtMod.Config, 'ui-worktree Config schema loaded')
      const wtmMod = await import(pathToFileURL(fromHost.resolve('@herenfor/dsh-tune/ui-worktree-manage/index.mjs')).href)
      assert.equal(typeof wtmMod.apply, 'function')
      assert.ok(wtmMod.Config, 'ui-worktree-manage Config schema loaded')
      const collaborative = await import(pathToFileURL(fromHost.resolve('@herenfor/dsh-tune/plugins/collaborative-preset.mjs')).href)
      const composed = collaborative.buildCollaborativeConfig({}, collaborative.standardComposition())
      for (const id of ['collaboration-prompt', 'tool-discovery', 'tool-use-prompt', 'tool-fs-search']) {
        const url = composed.plugins.find(row => row.id === id).name
        assert.ok(fileURLToPath(url).startsWith(installed), `installed collaborative child ${id}`)
      }
    } finally { process.argv[1] = old }
  }
  console.log(`Package OK: ${pkg.name}@${pkg.version}, ${names.length} files; offline install and preset resolution passed`)
} finally { rmSync(temp, { recursive: true, force: true }) }
