// Keep root package.json, shipped ui-*/package.json manifests, and ESM ?v=<version>
// cache-busting import specifiers in lockstep for fast hotfix releases.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/
const QUERY_RE = /(\.mjs\?v=)([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/g
const GENERATED_UI_MANIFESTS = new Set(['ui-chat'])

export function listShippedUiManifests(root = ROOT) {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('ui-') && !GENERATED_UI_MANIFESTS.has(entry.name))
    .map((entry) => join(root, entry.name, 'package.json'))
    .filter((file) => existsSync(file))
    .sort()
}

export function listVersionedSourceFiles(root = ROOT) {
  const files = []
  const pluginsDir = join(root, 'plugins')
  if (existsSync(pluginsDir)) {
    for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(join(pluginsDir, entry.name))
    }
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('ui-')) continue
    const idx = join(root, entry.name, 'index.mjs')
    if (existsSync(idx)) files.push(idx)
  }
  return files.sort()
}

// Verify that all shipped ui-*/package.json versions and every `?v=` suffix match root package.json.
export function checkVersionConsistency(root = ROOT) {
  const rootPkgPath = join(root, 'package.json')
  const expected = JSON.parse(readFileSync(rootPkgPath, 'utf8')).version
  const mismatches = []
  let queryCount = 0

  for (const manifest of listShippedUiManifests(root)) {
    const actual = JSON.parse(readFileSync(manifest, 'utf8')).version
    if (actual !== expected) {
      mismatches.push({ file: relative(root, manifest).replaceAll('\\', '/'), kind: 'manifest', expected, actual })
    }
  }

  for (const file of listVersionedSourceFiles(root)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(QUERY_RE)) {
      queryCount += 1
      const actual = match[2]
      if (actual !== expected) {
        mismatches.push({ file: relative(root, file).replaceAll('\\', '/'), kind: 'query', expected, actual })
      }
    }
  }

  return { expected, queryCount, manifests: listShippedUiManifests(root).length, mismatches }
}

// Update root package.json, all shipped ui-*/package.json files, and every `?v=` specifier.
export function bumpVersion(root = ROOT, nextVersion, { dryRun = false } = {}) {
  if (!SEMVER_RE.test(nextVersion)) {
    throw new Error(`Invalid semver version: ${nextVersion}`)
  }
  const changed = []
  const updateJsonVersion = (file) => {
    const before = readFileSync(file, 'utf8')
    const after = before.replace(/("version"\s*:\s*")([^"]+)(")/, `$1${nextVersion}$3`)
    if (after !== before) {
      if (!dryRun) writeFileSync(file, after)
      changed.push({ file: relative(root, file).replaceAll('\\', '/'), count: 1 })
    }
  }

  updateJsonVersion(join(root, 'package.json'))
  for (const manifest of listShippedUiManifests(root)) updateJsonVersion(manifest)

  for (const file of listVersionedSourceFiles(root)) {
    const before = readFileSync(file, 'utf8')
    let count = 0
    const after = before.replace(QUERY_RE, (_m, prefix, current) => {
      if (current !== nextVersion) count += 1
      return `${prefix}${nextVersion}`
    })
    if (count > 0 && after !== before) {
      if (!dryRun) writeFileSync(file, after)
      changed.push({ file: relative(root, file).replaceAll('\\', '/'), count })
    }
  }

  return { version: nextVersion, dryRun, changed }
}

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--check')) {
    const report = checkVersionConsistency(ROOT)
    if (report.mismatches.length > 0) {
      console.error(`Version drift detected (expected ${report.expected}):`)
      for (const item of report.mismatches) {
        console.error(`  - ${item.file} (${item.kind}): found ${item.actual}`)
      }
      process.exit(1)
    }
    console.log(`Versions consistent: ${report.expected} across root + ${report.manifests} UI manifests and ${report.queryCount} ?v= specifiers`)
    return
  }

  const dryRun = args.includes('--dry-run')
  const nextVersion = args.find((arg) => !arg.startsWith('-'))
  if (!nextVersion || !SEMVER_RE.test(nextVersion)) {
    console.error('usage: node scripts/bump-version.mjs <version> [--dry-run] | --check')
    process.exit(2)
  }

  const result = bumpVersion(ROOT, nextVersion, { dryRun })
  const verb = dryRun ? 'Would update' : 'Updated'
  console.log(`${verb} ${result.changed.length} files to ${result.version}:`)
  for (const item of result.changed) {
    console.log(`  - ${item.file} (${item.count})`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main()
}
