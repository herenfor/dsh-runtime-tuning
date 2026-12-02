import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createRecorder, logDir, rotateIfNeeded } from '../plugins/log.mjs'

const tempRoot = mkdtempSync(join(tmpdir(), 'dsh-log-test-'))
after(() => rmSync(tempRoot, { recursive: true, force: true }))

test('logDir follows DSH_HOME dynamically and ignores blank values', () => {
  const prev = process.env.DSH_HOME
  try {
    const custom = join(tempRoot, 'custom-home')
    process.env.DSH_HOME = custom
    assert.equal(logDir(), join(custom, 'logs', 'dsh-runtime-tuning'))
    process.env.DSH_HOME = '   '
    assert.ok(logDir().endsWith(join('.dsh', 'logs', 'dsh-runtime-tuning')))
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})

test('createRecorder writes JSONL and rotates into .1 when exceeding maxBytes', async () => {
  const dir = join(tempRoot, 'rotate')
  const record = createRecorder('sample.log', { dir, maxBytes: 180 })
  for (let i = 0; i < 6; i += 1) {
    record({ event: 'tick', i, payload: 'x'.repeat(40) })
  }
  await record.flush()

  const active = join(dir, 'sample.log')
  const backup = join(dir, 'sample.log.1')
  assert.ok(existsSync(active), 'active log exists')
  assert.ok(existsSync(backup), 'rotated backup .1 exists')

  const activeLines = readFileSync(active, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const backupLines = readFileSync(backup, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(activeLines.length >= 1)
  assert.ok(backupLines.length >= 1)
  assert.equal(activeLines.at(-1).i, 5)
})

test('rotateIfNeeded is a no-op when maxBytes <= 0 or file is missing', async () => {
  const missing = join(tempRoot, 'nope.log')
  assert.equal(await rotateIfNeeded(missing, 100), false)
  assert.equal(await rotateIfNeeded(missing, 0), false)
})

test('createRecorder picks up DSH_HOME changes after creation', async () => {
  const prev = process.env.DSH_HOME
  const homeA = join(tempRoot, 'home-a')
  const homeB = join(tempRoot, 'home-b')
  try {
    process.env.DSH_HOME = homeA
    const record = createRecorder('dynamic.log')
    record({ event: 'a' })
    await record.flush()

    process.env.DSH_HOME = homeB
    record({ event: 'b' })
    await record.flush()

    assert.ok(existsSync(join(homeA, 'logs', 'dsh-runtime-tuning', 'dynamic.log')))
    assert.ok(existsSync(join(homeB, 'logs', 'dsh-runtime-tuning', 'dynamic.log')))
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})
