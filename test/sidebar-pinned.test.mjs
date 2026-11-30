import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import {
  normalizePinnedState, owningParentFolder, pathNamespace, reconcilePinnedOrder,
  toggleProject, workspaceDropAnchor,
} from '../plugins/sidebar-pinned.mjs'

test('normalizes and reconciles pinned entries against current host rows', () => {
  const state = normalizePinnedState({ projects: ['p1', 'p1', 3], order: ['workspace:p1', 'bad', 'session:s1'] })
  assert.deepEqual(state, { projects: ['p1'], order: ['workspace:p1', 'bad', 'session:s1'] })
  assert.deepEqual(reconcilePinnedOrder(state, ['s2', 's1'], ['p1', 'p2']), {
    projects: ['p1'], order: ['workspace:p1', 'session:s1', 'session:s2'],
  })
  assert.deepEqual(toggleProject(state, 'p1'), { projects: [], order: ['bad', 'session:s1'] })
})

test('keeps Windows drives and WSL/POSIX roots in separate namespaces', () => {
  assert.equal(pathNamespace('C:\\Repo'), 'drive:c')
  assert.equal(pathNamespace('\\\\wsl.localhost\\Ubuntu\\Repo'), 'unc')
  assert.equal(pathNamespace('/home/u/repo'), 'posix')
  assert.equal(owningParentFolder('C:\\repo\\child', ['C:\\REPO', 'D:\\repo']), 'C:\\REPO')
  assert.equal(owningParentFolder('/home/u/repo', ['C:\\home\\u', '/home']), '/home')
})

test('calculates complete sibling anchors for first, middle, and last drops', () => {
  const items = [
    { workspaceId: 'root', path: '/home/u' },
    { workspaceId: 'a', path: '/home/u/a' },
    { workspaceId: 'b', path: '/home/u/b' },
    { workspaceId: 'c', path: '/home/u/c' },
  ]
  assert.equal(workspaceDropAnchor(items, 'c', 'a', 'before'), 'a')
  assert.equal(workspaceDropAnchor(items, 'a', 'b', 'after'), 'c')
  assert.equal(workspaceDropAnchor(items, 'a', 'root', 'before'), undefined)
  assert.equal(workspaceDropAnchor([
    { workspaceId: 'win', path: 'C:\\repo\\a' },
    { workspaceId: 'wsl', path: '\\\\wsl.localhost\\Ubuntu\\b' },
  ], 'win', 'wsl', 'after'), undefined)
})

test('ships a browser client manifest with the overlay package', () => {
  const root = join(import.meta.dirname, '..', 'ui-sidebar-pinned')
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.match(readFileSync(join(root, 'client.js'), 'utf8'), /runtime-tuning\.sidebar-pinned/)
})

test('registers the overlay and drag repair through the real client-loader shape', () => {
  const root = join(import.meta.dirname, '..', 'ui-sidebar-pinned')
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { registration = value } } },
    document: { addEventListener() {}, removeEventListener() {} },
    Element: class {},
  }
  vm.runInNewContext(readFileSync(join(root, 'client.js'), 'utf8'), sandbox)
  const React = { createElement() {}, useState() {}, useRef() {}, useEffect() {} }
  const module = registration.factory(id => id === 'react' ? React : {})
  let entries = 0
  let effects = 0
  module.apply({
    effect(fn) { effects++; return fn() },
    slots: { register() { entries++; return () => {} }, inject(_name, fn) { fn() } },
    workspaces: { list: { getSnapshot: () => ({ items: [], pinnedSessionIds: [] }) } },
    uiWorkspace: { openSession() {} },
  })
  assert.equal(registration.id, '@herenfor/dsh-tune-sidebar-pinned')
  assert.equal(entries, 1)
  assert.equal(effects, 1)
})
