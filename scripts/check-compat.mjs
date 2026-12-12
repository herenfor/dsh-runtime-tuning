// Read-only DSH host compatibility probe for @herenfor/dsh-tune.
// Usage:
//   npm run check:compat
//   npm run check:compat -- /path/to/dsh [--json]
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findHostPackage, patchClient } from '../plugins/chat-answer-fix.mjs'
import { patchPresentation } from '../plugins/chat-presentation.mjs'
import { parseEntries } from '../plugins/host-modules.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export function detectDefaultHost() {
  const candidates = [
    process.env.DSH_BIN,
    process.env.DSH_INSTALL_ANCHOR,
    join(homedir(), '.local/bin/dsh'),
    join(homedir(), '.local/share/dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js'),
  ]
  return candidates.find((p) => typeof p === 'string' && p.length > 0 && existsSync(p))
}

const entryOf = (exp, fallback) => (typeof exp === 'string' ? exp : exp?.default ?? exp?.import ?? fallback)

function readPkgJson(dir) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
}

async function importHostPkg(dir, pkgName) {
  const resolved = createRequire(join(dir, 'package.json')).resolve(`@deepseek-ai/${pkgName}`)
  return import(pathToFileURL(resolved).href)
}

function readClientSource(dir) {
  const pkg = readPkgJson(dir)
  const clientRel = entryOf(pkg.exports?.['./client'], './lib/client.js')
  const clientFile = join(dir, clientRel)
  if (!existsSync(clientFile)) return undefined
  return readFileSync(clientFile, 'utf8')
}

/** Run all non-destructive host compatibility checks against `hostAnchor`. */
export async function probeHostCompatibility(hostAnchor) {
  const checks = []
  const push = (group, id, status, detail, affected = []) => {
    checks.push({ group, id, status, detail, affected })
  }

  let dshVersion = 'unknown'
  try {
    const dshDir = findHostPackage(hostAnchor, 'dsh')
    dshVersion = readPkgJson(dshDir).version ?? 'unknown'
    push('host', 'dsh', 'PASS', `v${dshVersion} (${dshDir})`)
  } catch (error) {
    push('host', 'dsh', 'FAIL', String(error?.message ?? error))
    return {
      host: hostAnchor,
      dshVersion,
      checks,
      summary: summarize(checks),
    }
  }

  // 1. Server-side host packages and expected exports
  const legacy = /^0\.2\.2(?:-|$)/.test(dshVersion)
  const moduleSpecs = [
    { pkg: 'schemastery', exports: ['default'], affected: ['all Config schemas'], severity: 'DEGRADED' },
    { pkg: 'dsh-tools', exports: ['defineTool', 'ToolArgsError'], affected: ['ui-sidebar-open', 'ui-worktree-manage', 'tool-discovery', 'grep-enhanced'], severity: 'FAIL' },
    { pkg: 'dsh-fs', exports: ['FsError'], affected: ['ui-sidebar-open'], severity: 'DEGRADED' },
    { pkg: 'dsh-session', exports: ['SessionLogOffset', 'buildForkSeed'], affected: ['ui-worktree-manage (fork)', 'tool-discovery'], severity: 'DEGRADED' },
    { pkg: 'dsh-agent', exports: ['installModelSelection'], affected: ['ui-worktree-manage (fork)'], severity: 'DEGRADED' },
    { pkg: 'dsh-agent-preset', exports: ['default'], affected: ['collaborative-preset', 'tuned-preset'], severity: 'FAIL' },
    { pkg: 'dsh-agent-preset-registry', exports: [], affected: ['collaborative-preset'], severity: 'DEGRADED' },
    { pkg: 'cordis-plugin-include', exports: [legacy ? 'entryListSchema' : 'parseEntryYaml'], affected: ['collaborative-preset'], severity: 'DEGRADED' },
    { pkg: 'dsh-error', exports: ['HarnessError'], affected: ['approval-info'], severity: 'DEGRADED' },
    { pkg: 'dsh-typert-protocol', exports: ['TypertRemoteService', 'Remote'], affected: ['approval-info'], severity: 'DEGRADED' },
    { pkg: 'dsh-tool-ask-user', exports: ['apply'], affected: ['ask-nonblocking'], severity: 'DEGRADED' },
    { pkg: 'dsh-tool-fs-search', exports: ['apply'], affected: ['grep-enhanced'], severity: 'DEGRADED' },
    { pkg: legacy ? 'dsh-tool-executor-native' : 'dsh-tool-registry-native', exports: [legacy ? 'NativeToolExecutor' : 'NativeToolRegistry'], affected: ['tool-discovery'], severity: 'DEGRADED' },
    ...(legacy ? [] : [
      { pkg: 'dsh-session-store', exports: ['appendPluginRecord'], affected: ['tool-discovery'], severity: 'DEGRADED' },
      { pkg: 'dsh-client-ui-session-status', exports: [], affected: ['ui-sidebar-pinned'], severity: 'DEGRADED' },
    ]),
    { pkg: 'dsh-compaction-basic', exports: [], affected: ['compaction-effort (opt-in)'], severity: 'DEGRADED' },
  ]

  const resolvedDirs = new Map()
  for (const spec of moduleSpecs) {
    try {
      const dir = findHostPackage(hostAnchor, spec.pkg)
      resolvedDirs.set(spec.pkg, dir)
      const pkgMeta = readPkgJson(dir)
      if (spec.exports.length > 0) {
        const mod = await importHostPkg(dir, spec.pkg)
        const missing = spec.exports.filter((name) => mod?.[name] === undefined)
        if (missing.length > 0) {
          push('modules', spec.pkg, spec.severity, `v${pkgMeta.version} missing exports: ${missing.join(', ')}`, spec.affected)
          continue
        }
      }
      push('modules', spec.pkg, 'PASS', `v${pkgMeta.version}`)
    } catch (error) {
      push('modules', spec.pkg, spec.severity, String(error?.message ?? error).slice(0, 140), spec.affected)
    }
  }

  // 2. ui-chat patch anchors (read-only in memory)
  try {
    const chatDir = findHostPackage(hostAnchor, 'dsh-client-ui-chat')
    const chatPkg = readPkgJson(chatDir)
    const chatSrc = readClientSource(chatDir)
    if (!chatSrc) {
      push('ui-chat', 'client-source', 'FAIL', 'client.js missing in dsh-client-ui-chat', ['ui-chat'])
    } else {
      const base = patchClient(chatSrc)
      const pres = patchPresentation(base.text)
      const assetExport = entryOf(chatPkg.exports?.['./assets/*'], './lib/assets/*')
      const assetsOk = existsSync(join(chatDir, assetExport.replace(/\*.*$/, '')))
      const anchors = [
        ['answer', base.patched, 'FAIL'],
        ['settings', base.settings, 'FAIL'],
        ['closing', base.closing, 'DEGRADED'],
        ['tables', pres.tables, 'DEGRADED'],
        ['approval', pres.approval, 'DEGRADED'],
        ['assets', assetsOk, 'DEGRADED'],
      ]
      for (const [label, ok, sev] of anchors) {
        push('ui-chat', `anchor:${label}`, ok ? 'PASS' : sev, ok ? 'matched' : 'anchor missed on target DSH client.js', ['ui-chat'])
      }
      const chatMod = await importHostPkg(chatDir, 'dsh-client-ui-chat')
      const hasConfigDict = Boolean(chatMod?.Config?.dict && Object.keys(chatMod.Config.dict).length > 0)
      push('ui-chat', 'server-config', hasConfigDict ? 'PASS' : 'DEGRADED',
        hasConfigDict ? `fields: ${Object.keys(chatMod.Config.dict).join(', ')}` : 'official Config.dict missing or changed', ['ui-chat'])
    }
  } catch (error) {
    push('ui-chat', 'dsh-client-ui-chat', 'FAIL', String(error?.message ?? error).slice(0, 140), ['ui-chat'])
  }

  // 3. Standard preset composition (for collaborative-preset)
  try {
    const webDir = findHostPackage(hostAnchor, 'dsh-web-app')
    const patchFile = join(webDir, 'presets/standard.patch.yml')
    if (!existsSync(patchFile)) {
      push('presets', 'standard.patch.yml', 'FAIL', 'presets/standard.patch.yml missing in dsh-web-app', ['collaborative-preset'])
    } else {
      const regDir = resolvedDirs.get('dsh-agent-preset-registry') ?? findHostPackage(hostAnchor, 'dsh-agent-preset-registry')
      const includeDir = resolvedDirs.get('cordis-plugin-include') ?? findHostPackage(hostAnchor, 'cordis-plugin-include')
      const include = await importHostPkg(includeDir, 'cordis-plugin-include')
      const rows = parseEntries(readFileSync(patchFile, 'utf8'), include, regDir)
      const decl = rows.flatMap((r) => r.insert ?? [r]).find((r) => r.config?.id === 'standard')
      const ok = Array.isArray(decl?.config?.plugins) && decl.config.plugins.length > 0
      push('presets', 'standard.patch.yml', ok ? 'PASS' : 'FAIL',
        ok ? `${decl.config.plugins.length} plugins in standard preset` : 'standard preset declaration not found', ['collaborative-preset'])
    }
  } catch (error) {
    push('presets', 'standard.patch.yml', 'FAIL', String(error?.message ?? error).slice(0, 140), ['collaborative-preset'])
  }

  // 4. UI client DOM & slot contracts
  const uiChecks = [
    {
      pkg: 'dsh-client-ui-workspace',
      affected: ['ui-sidebar-pinned'],
      tokens: ['data-row-key', 'sidebar.workspaces', 'data-sidebar-list-area'],
      extra: (src) => {
        const keys = [...new Set(src.match(/dsh\.workspace\.view\.v\d+/g) ?? [])]
        return keys.length > 0
          ? { id: 'workspace-view-storage-key', status: 'PASS', detail: keys.join(', ') }
          : { id: 'workspace-view-storage-key', status: 'DEGRADED', detail: 'no dsh.workspace.view.v<N> key found' }
      },
    },
    { pkg: 'dsh-client-ui-sidebar', affected: ['ui-sidebar-pinned'], tokens: [] },
    { pkg: 'dsh-client-ui-layout', affected: ['ui-sidebar-pinned', 'ui-conversation-find'], tokens: ['shell.overlay'] },
    { pkg: 'dsh-client-ui-sidebar-right', affected: ['ui-worktree', 'ui-sidebar-open'], tokens: ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'] },
    {
      pkg: 'dsh-client-ui-conversation',
      affected: ['ui-conversation-find', 'ui-worktree', 'ui-worktree-manage'],
      tokens: ['conversation.session.header.utilities', 'conversation.session.header.actions', 'conversation.hero.options', 'conversation.input.dock'],
    },
    { pkg: 'dsh-client-ui-tool', affected: ['ui-sidebar-open', 'ui-worktree-manage'], tokens: ['tool.call.toolview'] },
    { pkg: 'dsh-client-ui-sidebar-documentpreview', affected: ['ui-sidebar-open'], tokens: [] },
    { pkg: 'dsh-client-ui-sidebar-browser', affected: ['ui-sidebar-open'], tokens: [] },
  ]

  for (const spec of uiChecks) {
    try {
      const dir = findHostPackage(hostAnchor, spec.pkg)
      const src = readClientSource(dir)
      if (src === undefined) {
        push('ui-slots', spec.pkg, 'DEGRADED', 'client.js not found', spec.affected)
        continue
      }
      const missing = spec.tokens.filter((token) => !src.includes(token))
      if (missing.length > 0) {
        push('ui-slots', spec.pkg, 'DEGRADED', `missing anchors: ${missing.join(', ')}`, spec.affected)
      } else {
        push('ui-slots', spec.pkg, 'PASS', spec.tokens.length ? `matched ${spec.tokens.length} anchors` : 'package present')
      }
      if (spec.extra) {
        const ex = spec.extra(src)
        push('ui-slots', ex.id, ex.status, ex.detail, spec.affected)
      }
    } catch (error) {
      push('ui-slots', spec.pkg, 'DEGRADED', String(error?.message ?? error).slice(0, 140), spec.affected)
    }
  }

  // 5. Upstream overlap watch
  try {
    const wtDir = findHostPackage(hostAnchor, 'dsh-experimental-tool-worktree')
    const wtVer = readPkgJson(wtDir).version ?? 'unknown'
    push('upstream', 'dsh-experimental-tool-worktree', 'PASS', `present (v${wtVer})`)
  } catch {
    push('upstream', 'dsh-experimental-tool-worktree', 'PASS', 'not installed in host')
  }

  return {
    host: hostAnchor,
    dshVersion,
    checks,
    summary: summarize(checks),
  }
}

function summarize(checks) {
  let pass = 0, degraded = 0, fail = 0
  for (const c of checks) {
    if (c.status === 'PASS') pass += 1
    else if (c.status === 'DEGRADED') degraded += 1
    else fail += 1
  }
  return { total: checks.length, pass, degraded, fail }
}

function printReport(report) {
  console.log(`DSH Compatibility Probe — host v${report.dshVersion}`)
  console.log(`Anchor: ${report.host}\n`)
  for (const check of report.checks) {
    const tag = check.status.padEnd(8)
    const scope = `${check.group}/${check.id}`.padEnd(46)
    const impact = check.status !== 'PASS' && check.affected.length > 0 ? ` [affects: ${check.affected.join(', ')}]` : ''
    console.log(`${tag} ${scope} ${check.detail}${impact}`)
  }
  const s = report.summary
  console.log(`\nSummary: ${s.pass} PASS, ${s.degraded} DEGRADED, ${s.fail} FAIL (${s.total} checks)`)
}

async function main() {
  const args = process.argv.slice(2)
  const jsonMode = args.includes('--json')
  const explicit = args.find((a) => !a.startsWith('-'))
  const hostAnchor = explicit ?? detectDefaultHost()
  if (!hostAnchor) {
    console.error('No DSH installation detected. Pass a DSH binary/package path: npm run check:compat -- /path/to/dsh')
    process.exit(2)
  }
  const report = await probeHostCompatibility(hostAnchor)
  if (jsonMode) console.log(JSON.stringify(report, null, 2))
  else printReport(report)
  process.exit(report.summary.fail > 0 ? 1 : 0)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main()
}
