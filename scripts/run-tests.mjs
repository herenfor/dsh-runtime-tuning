// Cross-platform test runner: expands test/*.test.mjs without shell globs (Windows-safe)
// and isolates DSH_HOME into a disposable temp directory so tests never pollute real logs.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cliArgs = process.argv.slice(2)
const hasExplicitTargets = cliArgs.some((arg) => !arg.startsWith('-'))

const files = hasExplicitTargets
  ? []
  : readdirSync(join(root, 'test'))
      .filter((name) => name.endsWith('.test.mjs'))
      .sort()
      .map((name) => join('test', name))

const useRealHome = process.env.DSH_TEST_USE_REAL_HOME === '1'
const tempHome = useRealHome ? undefined : mkdtempSync(join(tmpdir(), 'dsh-tune-test-home-'))

try {
  const env = { ...process.env }
  if (tempHome) env.DSH_HOME = tempHome
  const result = spawnSync(process.execPath, ['--test', ...files, ...cliArgs], {
    cwd: root,
    env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  process.exit(result.status ?? (result.signal ? 1 : 0))
} finally {
  if (tempHome) rmSync(tempHome, { recursive: true, force: true })
}
