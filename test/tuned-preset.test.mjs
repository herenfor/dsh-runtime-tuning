import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { hostImport, parseEntries } from '../plugins/host-modules.mjs'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'tuned-'))
const { findHostPackage } = await import('../plugins/chat-answer-fix.mjs')
const { TEXT, apply, resolvePresetConfig } = await import('../plugins/tool-use-prompt.mjs')

const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const tuned = patch.slice(patch.indexOf('- id: runtime-tuning-preset-tuned'))

test('tool-use-prompt 只加一段工具使用规则，不限制思考', () => {
  const sections = []
  apply({ systemPrompt: { section: (s) => sections.push(s), getSectionOrder: () => 10 } })
  assert.deepEqual(sections, [{ name: 'dsh-runtime-tuning-tool-use', order: 12, text: TEXT }])
  assert.match(TEXT, /parallel tool calls/)
  assert.match(TEXT, /not about thinking less/)
  assert.doesNotMatch(TEXT, /as few steps/)
})

test('调优预设去掉了定时、goal、计划模式、workflow 和 subagent_fork', () => {
  for (const gone of ['dsh-tool-schedule', 'dsh-tool-goal', 'dsh-command-goal', 'dsh-plan-mode', 'dsh-tool-workflow', 'dsh-workflow-ptc', 'provider: fork']) assert.equal(tuned.includes(gone), false, gone)
  assert.match(tuned, /name: '@herenfor\/dsh-tune\/plugins\/tool-use-prompt\.mjs'/)
})

const COMPACTION_EFFORT_PLUGIN = '@herenfor/dsh-tune/plugins/compaction-effort.mjs'
const OFFICIAL_COMPACTION_PLUGIN = '@deepseek-ai/dsh-compaction-basic'

function findHostDshBin() {
  const candidates = [
    process.env.DSH_BIN,
    join(homedir(), '.local/share/dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js'),
    join(homedir(), '.local/bin/dsh'),
    '/usr/local/bin/dsh',
  ].filter(Boolean)
  return candidates.find((candidate) => existsSync(candidate))
}

export function normalizeCompactionRow(id, text) {
  if (id !== 'compaction-basic' || typeof text !== 'string') return text
  const row = JSON.parse(text)
  if (row.name === COMPACTION_EFFORT_PLUGIN) {
    row.name = OFFICIAL_COMPACTION_PLUGIN
  }
  return JSON.stringify(row)
}

test('compaction-basic row normalization swaps only the compaction-basic plugin name and preserves drift detection', () => {
  const expected = JSON.stringify({ id: 'compaction-basic', name: OFFICIAL_COMPACTION_PLUGIN })
  const sameRow = JSON.stringify({ id: 'compaction-basic', name: COMPACTION_EFFORT_PLUGIN })
  assert.equal(normalizeCompactionRow('compaction-basic', sameRow), expected)

  const driftedConfig = JSON.stringify({ id: 'compaction-basic', name: COMPACTION_EFFORT_PLUGIN, maxTurns: 12 })
  assert.notEqual(normalizeCompactionRow('compaction-basic', driftedConfig), expected)

  const unrelatedRow = JSON.stringify({ id: 'compaction', name: COMPACTION_EFFORT_PLUGIN })
  assert.equal(normalizeCompactionRow('compaction', unrelatedRow), unrelatedRow)
})

async function hostPresets(dsh) {
  const include = await hostImport('cordis-plugin-include', dsh)
  const registry = findHostPackage(dsh, 'dsh-agent-preset-registry')
  const presetOf = (text, id) => parseEntries(text, include, registry)
    .flatMap(row => row.insert ?? [row]).find(row => row.config?.id === id).config.plugins
  const legacy = Boolean((await hostImport('dsh-session', dsh)).SessionStore)
  const previous = process.env.DSH_INSTALL_ANCHOR
  process.env.DSH_INSTALL_ANCHOR = dsh
  try {
    const { hostPlugins } = await import('../plugins/tuned-preset.mjs')
    return {
      tuned: hostPlugins(presetOf(patch, 'tuned'), legacy),
      standard: presetOf(readFileSync(join(findHostPackage(dsh, 'dsh-web-app'), 'presets/standard.patch.yml'), 'utf8'), 'standard'),
    }
  } finally {
    if (previous === undefined) delete process.env.DSH_INSTALL_ANCHOR
    else process.env.DSH_INSTALL_ANCHOR = previous
  }
}

test('L2：预设引用的官方包在本机 DSH 里都存在（含子路径导出）', async (t) => {
  const dsh = findHostDshBin()
  if (!dsh) return t.skip('host dsh install absent')
  const { tuned } = await hostPresets(dsh)
  const collect = rows => rows.flatMap(row => row.group ? collect(row.config) : [row.name])
  const names = collect(tuned).filter(name => name?.startsWith('@deepseek-ai/'))
  assert.ok(names.length >= 18)
  for (const name of names) {
    const [, pkg, ...sub] = name.split('/')
    const dir = findHostPackage(dsh, pkg)
    const exports = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).exports ?? {}
    if (sub.length) assert.ok(exports[`./${sub.join('/')}`] !== undefined, name)
  }
})

test('调优预设默认关闭（会话绑定预设，用的人自己打开），且默认沿用官方 compaction-basic', () => {
  assert.match(tuned, /^- id: runtime-tuning-preset-tuned\n      name: \.\/plugins\/tuned-preset\.mjs\n      disabled: true\n/)
  assert.match(tuned, /- id: compaction-basic\n(?:[ \t]+#[^\n]*\n)*[ \t]+name: '@deepseek-ai\/dsh-compaction-basic'\n/)
})

// 手写的预设不会跟着官方变：本机 DSH 的 standard 一改，这里就报出来，按报出的差异手动更新 cordis.patch.yml。
test('L2：调优预设与本机 DSH 的 standard 只差有意去掉和加上的几项', async (t) => {
  const dsh = findHostDshBin()
  if (!dsh) return t.skip('host dsh install absent')
  const presets = await hostPresets(dsh)
  const flat = (rows, out = new Map()) => {
    for (const { config, ...row } of rows ?? []) {
      if (row.group) flat(config, out)
      out.set(row.id, JSON.stringify(row.group ? row : { ...row, config }))
    }
    return out
  }
  const standard = flat(presets.standard)
  const ours = flat(presets.tuned)
  const removed = ['tool-schedule', 'command-goal', 'tool-goal', 'planning', 'plan-mode', 'tool-subagent-fork', 'workflow-ptc', 'tool-workflow']
  // standard 的 skill-filesystem.customSkillDirs 用声明文件里的 baseUrl 解析 @deepseek-ai/dsh-agent-preset/skills；
  // 调优预设声明在插件包里，照抄会在挂载时解析失败。调优模式因此没有 dsh-doc 技能，其余配置必须一致。
  const withoutSkillDirs = (row) => {
    const value = JSON.parse(row)
    if (value.config) {
      delete value.config.customSkillDirs
      if (Object.keys(value.config).length === 0) delete value.config
    }
    return JSON.stringify(value)
  }
  const drift = []
  for (const [id, row] of standard) {
    if (removed.includes(id)) continue
    const same = id === 'skill-filesystem'
      ? withoutSkillDirs(row) === ours.get(id)
      : row === normalizeCompactionRow(id, ours.get(id))
    if (!same) drift.push(`${id}\n  standard: ${row}\n  tuned:    ${ours.get(id)}`)
  }
  for (const id of ours.keys()) if (!standard.has(id) && id !== 'tool-use-prompt') drift.push(`${id} 只在调优预设里`)
  for (const id of removed) if (!standard.has(id)) drift.push(`${id} 已不在 standard 里，去掉的清单要更新`)
  assert.deepEqual(drift, [], `DSH 的 standard 变了，按下面的差异更新调优预设：\n${drift.join('\n')}`)
})


test('upgrade keeps the preset definition and anchors its own child independently of dependency aliases', () => {
  for (const name of ['@herenfor/dsh-tune/plugins/tool-use-prompt.mjs', 'dsh-runtime-tuning/plugins/tool-use-prompt.mjs']) {
    const config = { id: 'tuned', name: 'My tuning', order: 2, plugins: [{ id: 'tool-use-prompt', name }, { id: 'custom', name: 'user-custom-plugin', config: { enabled: true } }] }
    const url = 'file:///installed-under-old-alias/plugins/tool-use-prompt.mjs'
    const actual = resolvePresetConfig(config, url)
    assert.equal(actual.id, config.id); assert.equal(actual.name, config.name)
    assert.equal(actual.plugins[0].name, url)
    assert.equal(config.plugins[0].name, name)
    assert.equal(actual.plugins[1], config.plugins[1])
  }
  const custom = { plugins: [{ id: 'tool-use-prompt', name: 'user-replacement' }] }
  assert.equal(resolvePresetConfig(custom).plugins[0], custom.plugins[0])
  const saved = { plugins: [{ id: 'compaction-basic', name: 'file:///old/node_modules/@herenfor/dsh-tune/plugins/compaction-effort.mjs', config: { inheritReasoningEffort: false } }] }
  const updated = resolvePresetConfig(saved)
  assert.notEqual(updated.plugins[0].name, saved.plugins[0].name)
  assert.deepEqual(updated.plugins[0].config, saved.plugins[0].config)
  const customSummary = { plugins: [{ id: 'compaction-basic', name: 'file:///custom/compaction-effort.mjs' }] }
  assert.equal(resolvePresetConfig(customSummary).plugins[0], customSummary.plugins[0])
})
