import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { detectDefaultHost, probeHostCompatibility } from '../scripts/check-compat.mjs'

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-compat-test-'))
after(() => rmSync(tempRoot, { recursive: true, force: true }))

test('probeHostCompatibility reports FAIL cleanly on a broken/missing 0.2.3-like host without throwing', async () => {
  const fakeAnchor = join(tempRoot, 'broken-host', 'bin.js')
  mkdirSync(join(tempRoot, 'broken-host'), { recursive: true })
  writeFileSync(fakeAnchor, '')

  const report = await probeHostCompatibility(fakeAnchor)
  assert.equal(report.dshVersion, 'unknown')
  assert.ok(report.summary.fail >= 1)
  assert.equal(report.checks[0].id, 'dsh')
  assert.equal(report.checks[0].status, 'FAIL')
})

test('probeHostCompatibility passes against locally installed DSH host when available', async (t) => {
  const host = detectDefaultHost()
  if (!host) return t.skip('no local DSH host installed')

  const report = await probeHostCompatibility(host)
  assert.notEqual(report.dshVersion, 'unknown')
  assert.equal(report.summary.fail, 0, `unexpected FAIL checks: ${JSON.stringify(report.checks.filter((c) => c.status === 'FAIL'))}`)
  assert.ok(report.summary.pass >= 20)
  if (report.dshVersion === '0.3.0-rc.1') {
    assert.equal(report.summary.degraded, 0)
    for (const id of ['dsh-tool-registry-native', 'dsh-session-store', 'dsh-client-ui-session-status']) {
      assert.equal(report.checks.find(check => check.id === id)?.status, 'PASS')
    }
  }
})
