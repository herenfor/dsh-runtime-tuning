import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import {
  findWorkspaceViewKey, normalizePathInfo, normalizePinnedState, owningParentFolder, pathNamespace, projectVisibleSessions,
  reconcilePinnedOrder, reorderPinnedEntries, toggleProject, toggleProjectExpanded,
  workspaceDropAnchor, workspaceDropPlan,
} from '../plugins/sidebar-pinned.mjs'

test('normalizes, reconciles, toggles, and reorders pinned projects and sessions', () => {
  const state = normalizePinnedState({
    projects: ['p1', 'p1', 3],
    order: ['session:s1', 'workspace:p1', 'bad', 'workspace:p2'],
    expanded: { p1: false, ghost: true, bad: 'yes' },
  })
  assert.deepEqual(state, {
    projects: ['p1'],
    order: ['session:s1', 'workspace:p1', 'bad', 'workspace:p2'],
    expanded: { p1: false, ghost: true },
  })

  // Pending load (ready: false) must preserve persisted projects, session order, and expanded flags.
  assert.deepEqual(reconcilePinnedOrder(state, [], [], { ready: false }), {
    projects: ['p1'],
    order: ['session:s1', 'workspace:p1', 'workspace:p2'],
    expanded: { p1: false, ghost: true },
  })

  // Ready reconcile prunes unpinned workspace keys and deleted workspaces while keeping manual order.
  const reconciled = reconcilePinnedOrder(state, ['s2', 's1'], ['p1', 'p2'], { ready: true })
  assert.deepEqual(reconciled, {
    projects: ['p1'],
    order: ['session:s1', 'workspace:p1', 'session:s2'],
    expanded: { p1: false },
  })

  // Mixed manual reorder before/after.
  assert.deepEqual(
    reorderPinnedEntries(reconciled.order, 'session:s2', 'workspace:p1', 'before'),
    ['session:s1', 'session:s2', 'workspace:p1'],
  )
  assert.deepEqual(
    reorderPinnedEntries(reconciled.order, 'session:s1', 'workspace:p1', 'after'),
    ['workspace:p1', 'session:s1', 'session:s2'],
  )

  // Toggle project pin/unpin & expand/collapse.
  const added = toggleProject(reconciled, 'p2')
  assert.deepEqual(added.projects, ['p1', 'p2'])
  assert.equal(added.order[0], 'workspace:p2')
  assert.equal(added.expanded.p2, true)
  assert.equal(toggleProjectExpanded(added, 'p2').expanded.p2, false)

  const removed = toggleProject(added, 'p2')
  assert.deepEqual(removed.projects, ['p1'])
  assert.ok(!removed.order.includes('workspace:p2'))
  assert.equal('p2' in removed.expanded, false)
})

test('projectVisibleSessions hides pinned sessions inside pinned project and restores on unpin', () => {
  const workspace = { workspaceId: 'w1', sessionIds: ['s1', 's2', 's3', 's4', 's5', 's6'] }
  const byId = {
    s1: { id: 's1', title: 'One', updatedAt: 100 },
    s2: { id: 's2', title: 'Two', updatedAt: 300 },
    s3: { id: 's3', title: 'Archived', updatedAt: 400 },
    s4: { id: 's4', title: 'Sub', origin: 'subagent', updatedAt: 500 },
    s5: { id: 's5', title: '', blank: true, updatedAt: 200 },
    s6: { id: 's6', title: '', blank: true, updatedAt: 50 },
  }

  // While s2 is pinned, it is excluded from w1 (shown once as standalone top-level entry).
  const whilePinned = projectVisibleSessions(workspace, byId, {
    pinnedSessionIds: ['s2'],
    archivedSessionIds: ['s3'],
    currentSessionId: 's6',
  })
  assert.deepEqual(whilePinned.map(s => s.id), ['s6', 's1'])

  // Once s2 is unpinned, it immediately returns inside w1 (ordered by recency or manual).
  const afterUnpin = projectVisibleSessions(workspace, byId, {
    pinnedSessionIds: [],
    archivedSessionIds: ['s3'],
    currentSessionId: 's6',
  })
  assert.deepEqual(afterUnpin.map(s => s.id), ['s6', 's2', 's1'])

  const manual = projectVisibleSessions(workspace, byId, {
    pinnedSessionIds: [],
    archivedSessionIds: ['s3'],
    orderBy: 'manual',
    manualOrder: ['s1', 's2'],
  })
  assert.deepEqual(manual.map(s => s.id), ['s1', 's2'])
})

test('isolates Windows drives, WSL UNC, /mnt drives, and POSIX namespaces', () => {
  assert.equal(pathNamespace('C:\\Repo'), 'drive:c')
  assert.equal(pathNamespace('\\\\wsl.localhost\\Ubuntu\\home\\u'), 'wsl:ubuntu')
  assert.equal(pathNamespace('\\\\wsl$\\ubuntu\\home\\u\\repo'), 'wsl:ubuntu')
  assert.equal(pathNamespace('/mnt/c/Users/dev'), 'mnt:c')
  assert.equal(pathNamespace('/home/u/repo'), 'posix')
  assert.equal(owningParentFolder('C:\\repo\\child', ['C:\\REPO', 'D:\\repo']), 'C:\\REPO')
  assert.equal(owningParentFolder('\\\\wsl$\\Ubuntu\\home\\u\\sub', ['\\\\wsl.localhost\\ubuntu\\home\\u']), '\\\\wsl.localhost\\ubuntu\\home\\u')
  assert.equal(owningParentFolder('/mnt/c/work/a', ['/mnt/c/work', '/']), '/mnt/c/work')
  assert.equal(owningParentFolder('/home/u/repo', ['C:\\home\\u', '/', '/home']), '/home')
  assert.equal(owningParentFolder('/home', ['/']), '/')
})

test('workspaceDropPlan handles flat unrestricted drags and nested tree drags accurately', () => {
  const mixed = [
    { workspaceId: 'parent', path: '/home/u/test' },
    { workspaceId: 'childA', path: '/home/u/test/a' },
    { workspaceId: 'childB', path: '/home/u/test/b' },
    { workspaceId: 'mntC', path: '/mnt/c/Users/dev' },
    { workspaceId: 'winC', path: 'C:\\Work\\proj' },
    { workspaceId: 'wsl', path: '\\\\wsl.localhost\\Ubuntu\\home\\u\\p' },
  ]

  // Flat mode (nested: false): any folder can move freely before/after any other folder.
  assert.deepEqual(workspaceDropPlan(mixed, 'childA', 'mntC', 'after', { nested: false }), {
    valid: true, noOp: false, targetId: 'mntC', half: 'after', beforeWorkspaceId: 'winC',
  })
  assert.deepEqual(workspaceDropPlan(mixed, 'winC', 'parent', 'before', { nested: false }), {
    valid: true, noOp: false, targetId: 'parent', half: 'before', beforeWorkspaceId: 'parent',
  })
  assert.deepEqual(workspaceDropPlan(mixed, 'parent', 'wsl', 'after', { nested: false }), {
    valid: true, noOp: false, targetId: 'wsl', half: 'after', beforeWorkspaceId: undefined,
  })
  // No-op when dropping right next to own current position.
  assert.deepEqual(workspaceDropPlan(mixed, 'mntC', 'winC', 'before', { nested: false }), {
    valid: true, noOp: true, targetId: 'winC', half: 'before',
  })

  // Tree mode (nested: true): dragging a root over a nested child resolves to its root ancestor.
  assert.deepEqual(workspaceDropPlan(mixed, 'mntC', 'childA', 'before', { nested: true }), {
    valid: true, noOp: false, targetId: 'parent', half: 'before', beforeWorkspaceId: 'parent',
  })
  // Tree mode: dropping childA after its last sibling childB anchors before next non-descendant (mntC), not undefined!
  assert.deepEqual(workspaceDropPlan(mixed, 'childA', 'childB', 'after', { nested: true }), {
    valid: true, noOp: false, targetId: 'childB', half: 'after', beforeWorkspaceId: 'mntC',
  })
  // Backward-compatible workspaceDropAnchor helper.
  assert.equal(workspaceDropAnchor(mixed, 'childB', 'childA', 'before'), 'childA')
  assert.equal(workspaceDropAnchor(mixed, 'childA', 'parent', 'before'), undefined)
})

class FakeElement {
  constructor(tag, attrs = {}, rect = { top: 0, bottom: 32, left: 0, right: 240, width: 240, height: 32 }) {
    this.tagName = tag.toUpperCase()
    this.attributes = new Map()
    this.children = []
    this.parentElement = null
    this.parentNode = null
    this.listeners = new Map()
    this.innerHTML = ''
    this.textContent = ''
    this.title = ''
    this.value = ''
    this.className = attrs.className || ''
    this._rect = rect
    this.dataset = new Proxy({}, {
      get: (_t, key) => this.attributes.get(`data-${String(key).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`),
      set: (_t, key, val) => {
        this.attributes.set(`data-${String(key).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`, String(val))
        return true
      },
    })
    for (const [k, v] of Object.entries(attrs)) {
      if (k !== 'className') this.attributes.set(k, String(v))
    }
  }
  get isConnected() {
    let cur = this
    while (cur.parentElement) cur = cur.parentElement
    return cur.tagName === 'DOCUMENT' || cur.tagName === 'BODY' || cur.tagName === 'HEAD'
  }
  get firstElementChild() { return this.children[0] || null }
  get nextElementSibling() {
    if (!this.parentElement) return null
    const idx = this.parentElement.children.indexOf(this)
    return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null
  }
  insertBefore(node, refNode) {
    if (node.parentElement) node.remove()
    node.parentElement = this; node.parentNode = this
    const idx = refNode ? this.children.indexOf(refNode) : -1
    if (idx < 0) this.children.push(node)
    else this.children.splice(idx, 0, node)
    return node
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)) }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null }
  hasAttribute(k) { return this.attributes.has(k) }
  removeAttribute(k) { this.attributes.delete(k) }
  getBoundingClientRect() { return this._rect }
  append(...nodes) {
    for (const n of nodes) {
      if (n.parentElement) n.remove()
      n.parentElement = this; n.parentNode = this
      this.children.push(n)
    }
  }
  appendChild(n) { this.append(n); return n }
  prepend(...nodes) {
    for (const n of [...nodes].reverse()) {
      if (n.parentElement) n.remove()
      n.parentElement = this; n.parentNode = this
      this.children.unshift(n)
    }
  }
  remove() {
    if (!this.parentElement) return
    const idx = this.parentElement.children.indexOf(this)
    if (idx >= 0) this.parentElement.children.splice(idx, 1)
    this.parentElement = null; this.parentNode = null
  }
  contains(node) {
    let cur = node
    while (cur) { if (cur === this) return true; cur = cur.parentElement }
    return false
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(fn)
  }
  dispatch(type, event = {}) {
    event.currentTarget = this
    event.target = event.target || this
    for (const fn of this.listeners.get(type) || []) fn(event)
  }
  matches(selector) {
    if (selector === '[data-sidebar-list-area]') return this.hasAttribute('data-sidebar-list-area')
    if (selector === '[data-runtime-pinned-host]') return this.hasAttribute('data-runtime-pinned-host')
    if (selector === '[data-runtime-pinned-hidden]') return this.hasAttribute('data-runtime-pinned-hidden')
    if (selector === '[data-runtime-pinned-project-button]') return this.hasAttribute('data-runtime-pinned-project-button')
    if (selector === '[data-runtime-pinned-entry]') return this.hasAttribute('data-runtime-pinned-entry')
    if (selector === '[data-runtime-tuning-pinned-css]') return this.hasAttribute('data-runtime-tuning-pinned-css')
    if (selector === '[data-runtime-tuning-pinned-hide-css]') return this.hasAttribute('data-runtime-tuning-pinned-hide-css')
    if (selector === '[data-slot="sidebar.workspaces"]') return this.getAttribute('data-slot') === 'sidebar.workspaces'
    if (selector === '[data-sidebar-workspace-header] input') {
      return this.tagName === 'INPUT' && Boolean(this.closest('[data-sidebar-workspace-header]'))
    }
    if (selector === '[data-sidebar-workspace-header]') return this.hasAttribute('data-sidebar-workspace-header')
    if (selector === '[role="group"]') return this.getAttribute('role') === 'group'
    if (selector === '[class*="rowActions"]') return this.className.includes('rowActions')
    if (selector === '[data-row-key^="workspace:"]') return (this.getAttribute('data-row-key') || '').startsWith('workspace:')
    if (selector === '[data-row-key^="session:"]') return (this.getAttribute('data-row-key') || '').startsWith('session:')
    return false
  }
  closest(selector) {
    let cur = this
    while (cur) { if (cur.matches(selector)) return cur; cur = cur.parentElement }
    return null
  }
  querySelectorAll(selector) {
    const out = []
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
}

function createFakeDom(initialStorage = {}) {
  const docRoot = new FakeElement('document')
  const head = new FakeElement('head')
  const body = new FakeElement('body')
  docRoot.append(head, body)
  const docListeners = new Map()
  const store = new Map(Object.entries(initialStorage))
  const document = {
    head, body,
    createElement: (tag) => new FakeElement(tag),
    querySelector: (sel) => docRoot.querySelector(sel),
    querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, [])
      docListeners.get(type).push(fn)
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    emit(type, event) {
      for (const fn of [...(docListeners.get(type) || [])]) fn(event)
    },
  }
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: (k) => { store.delete(k) },
  }
  return { document, localStorage, store }
}

function loadClientModule(sandboxExtras = {}, reactImpl, reactDomImpl) {
  const root = join(import.meta.dirname, '..', 'ui-sidebar-pinned')
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { registration = value } }, addEventListener() {}, removeEventListener() {} },
    Element: FakeElement,
    queueMicrotask,
    console,
    ...sandboxExtras,
  }
  vm.runInNewContext(readFileSync(join(root, 'client.js'), 'utf8'), sandbox)
  const mod = registration.factory(id => {
    if (id === 'react') return reactImpl
    if (id === 'react-dom') return reactDomImpl
    return {}
  })
  return { registration, mod }
}

test('ships a browser client manifest and registers overlay, context menu, and drag repair', () => {
  const root = join(import.meta.dirname, '..', 'ui-sidebar-pinned')
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-context-menu'))
  assert.ok(!manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'))

  const { document, localStorage } = createFakeDom()
  const React = { createElement() {}, useState(i) { return [typeof i === 'function' ? i() : i, () => {}] }, useRef(v) { return { current: v } }, useEffect() {} }
  const { registration, mod } = loadClientModule({ document, localStorage }, React, {})
  assert.deepEqual([...mod.inject], ['slots', 'workspaces', 'sessions', 'uiWorkspace'])
  let slots = 0
  let effects = 0
  let menus = 0
  const ctx = {
    effect(fn) { effects++; return fn() },
    inject(_deps, fn) { fn(ctx) },
    contextMenus: { register(item) { menus++; assert.equal(item.id, 'runtime-tuning.workspace.pin'); return () => {} } },
    slots: { register() { slots++; return () => {} }, inject(_name, fn) { fn() } },
    workspaces: { list: { getSnapshot: () => ({ items: [], pinnedSessionIds: [], archivedSessionIds: [] }) } },
    sessions: { list: { getSnapshot: () => ({ ids: [], byId: {} }) } },
    uiWorkspace: { openSession() {}, startSession() {} },
  }
  mod.apply(ctx)
  assert.equal(registration.id, '@herenfor/dsh-tune-sidebar-pinned')
  assert.equal(slots, 1)
  assert.equal(menus, 1)
  assert.ok(effects >= 2)
})

test('pinned sidebar activates with embedded, split, or absent session status', async (t) => {
  if (!process.env.DSH_BIN) return t.skip('DSH_BIN unavailable')
  const { hostImport } = await import('../plugins/host-modules.mjs')
  const { Context } = await hostImport('cordis', process.env.DSH_BIN)
  for (const shape of ['embedded', 'split', 'absent']) {
    const ctx = new Context()
    try {
      const { mod } = loadClientModule(createFakeDom(), {}, {})
      let overlay
      ctx.provide('slots', {
        inject(_slot, register) { register() },
        register(options) { overlay = options },
      })
      for (const key of ['workspaces', 'sessions', 'uiWorkspace']) ctx.provide(key, {})
      const status = { getSnapshot: () => shape }
      if (shape === 'embedded') ctx.provide('uiSession', { sessionStatus: status })
      if (shape === 'split') ctx.provide('uiSession.sessionStatus', status)
      await ctx.plugin(mod)
      await ctx.fiber.await()
      assert.ok(overlay, shape)
      assert.equal(overlay.inject().statusSource?.getSnapshot(), shape === 'absent' ? undefined : shape)
    } finally { await ctx.fiber.dispose() }
  }
})

test('workspace drag repair works in flat mode and nested tree mode without native race', () => {
  const items = [
    { workspaceId: 'parent', path: '/home/u/test' },
    { workspaceId: 'childA', path: '/home/u/test/a' },
    { workspaceId: 'childB', path: '/home/u/test/b' },
    { workspaceId: 'mntC', path: '/mnt/c/Work' },
  ]
  const { document, localStorage } = createFakeDom({
    'dsh.workspace.view.v5': JSON.stringify({ groupBy: 'workspace', orderBy: 'updated' }),
  })
  const listArea = new FakeElement('div', { 'data-sidebar-list-area': '' })
  const makeSection = (id, top, height = 40) => {
    const sec = new FakeElement('div', { className: 'groupSection' }, { top, bottom: top + height, left: 0, right: 240, width: 240, height })
    const row = new FakeElement('div', { 'data-row-key': `workspace:${id}` }, { top, bottom: top + 32, left: 0, right: 240, width: 240, height: 32 })
    sec.append(row)
    return { sec, row }
  }
  const sParent = makeSection('parent', 0)
  const sChildA = makeSection('childA', 44)
  const sChildB = makeSection('childB', 88)
  const sMntC = makeSection('mntC', 132)
  listArea.append(sParent.sec, sChildA.sec, sChildB.sec, sMntC.sec)
  document.body.append(listArea)

  const calls = []
  const React = { createElement() {}, useState(i) { return [typeof i === 'function' ? i() : i, () => {}] }, useRef(v) { return { current: v } }, useEffect() {} }
  const { mod } = loadClientModule({ document, localStorage }, React, {})
  mod.apply({
    effect(fn) { return fn() },
    slots: { register() { return () => {} }, inject() {} },
    workspaces: {
      list: { getSnapshot: () => ({ items, pinnedSessionIds: [], archivedSessionIds: [] }) },
      insertBefore(src, before) { calls.push([src, before]); return Promise.resolve() },
    },
    sessions: { list: { getSnapshot: () => ({ ids: [], byId: {} }) } },
    uiWorkspace: { openSession() {} },
  })

  // Flat mode: drag childA after mntC (cross-filesystem + child-to-root allowed in flat mode).
  let prevented = false
  let stopped = false
  const makeEv = (target, clientY) => ({
    target, clientY, dataTransfer: { dropEffect: '' },
    preventDefault() { prevented = true }, stopPropagation() { stopped = true },
  })
  document.emit('dragstart', makeEv(sChildA.row, 50))
  document.emit('dragover', makeEv(sMntC.sec, 165))
  assert.equal(prevented, true)
  assert.equal(stopped, true)
  assert.equal(sMntC.sec.getAttribute('data-runtime-workspace-drop'), 'after')
  document.emit('drop', makeEv(sMntC.sec, 165))
  assert.deepEqual(calls, [['childA', undefined]])
  assert.equal(sMntC.sec.hasAttribute('data-runtime-workspace-drop'), false)

  // Tree mode: drag childA after last sibling childB -> anchors before mntC (never flung to bottom).
  localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({ groupBy: 'workspace-tree', orderBy: 'updated' }))
  document.emit('dragstart', makeEv(sChildA.row, 50))
  document.emit('dragover', makeEv(sChildB.sec, 120))
  assert.equal(sChildB.sec.getAttribute('data-runtime-workspace-drop'), 'after')
  document.emit('drop', makeEv(sChildB.sec, 120))
  assert.deepEqual(calls[1], ['childA', 'mntC'])
})

test('swallow-proof DOM sync hides only rendered entries, preserves unpinned nested children, and avoids stale pin closures', () => {
  const { document, localStorage } = createFakeDom({
    'dsh.tune.sidebar-pinned.v1': JSON.stringify({ projects: ['parent'], order: ['workspace:parent', 'session:s1'], expanded: { parent: true } }),
  })
  const listArea = new FakeElement('div', { 'data-sidebar-list-area': '' }, { top: 0, bottom: 400, left: 0, right: 240, width: 240, height: 400 })
  const tree = new FakeElement('div', { className: 'tree' })
  const parentSec = new FakeElement('div', { className: 'groupSection' })
  const parentRow = new FakeElement('div', { 'data-row-key': 'workspace:parent' })
  const parentActions = new FakeElement('span', { className: 'rowActions' })
  parentRow.append(parentActions)
  const nestedGroup = new FakeElement('div', { role: 'group' })
  const childSec = new FakeElement('div', { className: 'groupSection' })
  const childRow = new FakeElement('div', { 'data-row-key': 'workspace:child' })
  childRow.append(new FakeElement('span', { className: 'rowActions' }))
  childSec.append(childRow)
  nestedGroup.append(childSec)
  const s1Row = new FakeElement('div', { 'data-row-key': 'session:s1' })
  parentSec.append(parentRow, nestedGroup, s1Row)
  tree.append(parentSec)
  listArea.append(tree)
  document.body.append(listArea)

  // Minimal synchronous React harness for PinnedPortalHost effects.
  let stateVals = []
  let refVals = []
  let effects = []
  let idxState = 0
  let idxRef = 0
  let registered = null
  const panelEl = new FakeElement('div', { 'data-runtime-pinned-panel': '' }, { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
  const entryParent = new FakeElement('div', { 'data-runtime-pinned-entry': 'workspace:parent' })
  const entryS1 = new FakeElement('div', { 'data-runtime-pinned-entry': 'session:s1' })
  panelEl.append(entryParent, entryS1)

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(init) {
      const i = idxState++
      if (!(i in stateVals)) stateVals[i] = typeof init === 'function' ? init() : init
      return [stateVals[i], (v) => { stateVals[i] = typeof v === 'function' ? v(stateVals[i]) : v }]
    },
    useRef(init) {
      const i = idxRef++
      if (!(i in refVals)) refVals[i] = { current: init }
      return refVals[i]
    },
    useEffect(fn) { effects.push(fn) },
  }
  const ReactDOM = { createPortal: (node, container) => ({ portal: true, node, container }) }
  const { mod } = loadClientModule({ document, localStorage }, React, ReactDOM)
  const workspacesSnap = {
    phase: 'ready',
    items: [
      { workspaceId: 'parent', title: 'Parent', path: '/home/u/p', sessionIds: ['s1'] },
      { workspaceId: 'child', title: 'Child', path: '/home/u/p/c', sessionIds: [] },
    ],
    pinnedSessionIds: ['s1'],
    archivedSessionIds: [],
  }
  mod.apply({
    effect(fn) { return fn() },
    slots: {
      register(opts, comp) { registered = { opts, comp }; return () => {} },
      inject(_name, fn) { fn() },
    },
    workspaces: { list: { getSnapshot: () => workspacesSnap, subscribe: () => () => {} } },
    sessions: { list: { getSnapshot: () => ({ ids: ['s1'], byId: { s1: { id: 's1', title: 'S1' } } }), subscribe: () => () => {} } },
    uiWorkspace: { openSession() {}, startSession() {} },
  })

  const injected = registered.opts.inject()
  const renderHost = () => {
    idxState = 0; idxRef = 0; effects = []
    const out = registered.comp(injected)
    for (const fn of effects) fn()
    return out
  }

  // Pass 1: mounts hostEl into listArea; panel has 0x0 rect so NOTHING is hidden (swallow-proof!).
  renderHost()
  const hostEl = listArea.firstElementChild
  assert.equal(hostEl.hasAttribute('data-runtime-pinned-host'), true)
  hostEl.append(panelEl)
  refVals[0].current = panelEl // panelRef
  renderHost()
  assert.equal(s1Row.hasAttribute('data-runtime-pinned-hidden'), false)
  assert.equal(parentRow.hasAttribute('data-runtime-pinned-hidden'), false)

  // Pass 2: once panel has real non-zero geometry, s1 is hidden, parent hides only non-[role="group"] members, and unpinned child stays visible!
  panelEl._rect = { top: 0, bottom: 96, left: 0, right: 240, width: 240, height: 96 }
  renderHost()
  assert.equal(s1Row.getAttribute('data-runtime-pinned-hidden'), 'member')
  assert.equal(parentRow.getAttribute('data-runtime-pinned-hidden'), 'member')
  assert.equal(parentSec.hasAttribute('data-runtime-pinned-hidden'), false)
  assert.equal(nestedGroup.hasAttribute('data-runtime-pinned-hidden'), false)
  assert.equal(childSec.hasAttribute('data-runtime-pinned-hidden'), false)

  // Clicking injected pin button on child workspace toggles child into pinStore directly (no stale closure).
  const childBtn = childRow.querySelector('[data-runtime-pinned-project-button]')
  assert.ok(childBtn)
  childBtn.dispatch('click', { stopPropagation() {} })
  assert.ok(injected.pinStore.getSnapshot().projects.includes('child'))
  childBtn.dispatch('click', { stopPropagation() {} })
  assert.ok(!injected.pinStore.getSnapshot().projects.includes('child'))
})

test('MutationObserver stays quiescent on mount without microtask loop or duplicate host divs', async () => {
  const { document, localStorage } = createFakeDom({
    'dsh.tune.sidebar-pinned.v1': JSON.stringify({ projects: ['w1'], order: ['workspace:w1'], expanded: { w1: true } }),
  })
  const activeObservers = new Set()
  const notifyMutation = (target) => {
    for (const obs of activeObservers) obs._record(target)
  }
  const origAppend = FakeElement.prototype.append
  const origPrepend = FakeElement.prototype.prepend
  const origSetAttr = FakeElement.prototype.setAttribute
  const origRemoveAttr = FakeElement.prototype.removeAttribute
  FakeElement.prototype.append = function (...nodes) { origAppend.apply(this, nodes); notifyMutation(this) }
  FakeElement.prototype.prepend = function (...nodes) { origPrepend.apply(this, nodes); notifyMutation(this) }
  FakeElement.prototype.setAttribute = function (k, v) { origSetAttr.call(this, k, v); notifyMutation(this) }
  FakeElement.prototype.removeAttribute = function (k) { origRemoveAttr.call(this, k); notifyMutation(this) }

  try {
    let observerCallbacks = 0
    class FakeMutationObserver {
      constructor(cb) { this.cb = cb; this.target = null; this.queue = []; this.pending = false }
      observe(target) { this.target = target; activeObservers.add(this) }
      disconnect() { this.target = null; this.queue = []; activeObservers.delete(this) }
      takeRecords() { const out = this.queue; this.queue = []; return out }
      _record(node) {
        if (!this.target || !this.target.contains(node)) return
        this.queue.push({ target: node })
        if (this.pending) return
        this.pending = true
        queueMicrotask(() => {
          this.pending = false
          if (this.queue.length === 0) return
          const batch = this.takeRecords()
          observerCallbacks++
          this.cb(batch, this)
        })
      }
    }

    const rafQueue = new Map()
    let nextRafId = 1
    let rafScheduled = 0
    const requestAnimationFrame = (fn) => { rafScheduled++; const id = nextRafId++; rafQueue.set(id, fn); return id }
    const cancelAnimationFrame = (id) => { rafQueue.delete(id) }

    const slotWrap = new FakeElement('div', { 'data-slot': 'sidebar.workspaces' })
    const listArea = new FakeElement('div', { 'data-sidebar-list-area': '' })
    const tree = new FakeElement('div', { className: 'tree' })
    const sec1 = new FakeElement('div', { className: 'groupSection' })
    const row1 = new FakeElement('div', { 'data-row-key': 'workspace:w1' })
    row1.append(new FakeElement('span', { className: 'rowActions' }))
    sec1.append(row1)
    tree.append(sec1)
    listArea.append(tree)
    slotWrap.append(listArea)
    document.body.append(slotWrap)

    const stateVals = []
    const refVals = []
    let mountEffect = null
    let idxState = 0
    let idxRef = 0
    let registered = null
    const React = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState(init) {
        const i = idxState++
        if (!(i in stateVals)) stateVals[i] = typeof init === 'function' ? init() : init
        return [stateVals[i], (v) => { stateVals[i] = typeof v === 'function' ? v(stateVals[i]) : v }]
      },
      useRef(init) {
        const i = idxRef++
        if (!(i in refVals)) refVals[i] = { current: init }
        return refVals[i]
      },
      useEffect(fn, deps) {
        if (Array.isArray(deps) && deps.length === 0 && !mountEffect) mountEffect = fn
      },
    }
    const ReactDOM = { createPortal: (node, container) => ({ portal: true, node, container }) }
    const { mod } = loadClientModule(
      { document, localStorage, MutationObserver: FakeMutationObserver, requestAnimationFrame, cancelAnimationFrame },
      React,
      ReactDOM,
    )
    const workspacesSnap = {
      phase: 'ready',
      items: [
        { workspaceId: 'w1', title: 'One', path: '/home/u/1', sessionIds: [] },
        { workspaceId: 'w2', title: 'Two', path: '/home/u/2', sessionIds: [] },
      ],
      pinnedSessionIds: [],
      archivedSessionIds: [],
    }
    mod.apply({
      effect(fn) { return fn() },
      slots: { register(opts, comp) { registered = { opts, comp }; return () => {} }, inject(_n, fn) { fn() } },
      workspaces: { list: { getSnapshot: () => workspacesSnap, subscribe: () => () => {} } },
      sessions: { list: { getSnapshot: () => ({ ids: [], byId: {} }), subscribe: () => () => {} } },
      uiWorkspace: { openSession() {}, startSession() {} },
    })

    // First render + mount effect WITHOUT re-rendering React state yet (the exact race that previously froze Chrome!).
    const injected = registered.opts.inject()
    registered.comp(injected)
    const cleanup = mountEffect()

    // Flush microtasks: self-mutations must be drained by takeRecords() -> zero observer loops, exactly 1 host div!
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(listArea.querySelectorAll('[data-runtime-pinned-host]').length, 1)
    assert.equal(observerCallbacks, 0)
    assert.equal(rafQueue.size, 0)

    // Mutations inside our own portal host must be ignored (0 frames scheduled).
    const hostEl = listArea.querySelector('[data-runtime-pinned-host]')
    hostEl.append(new FakeElement('div', { 'data-runtime-pinned-panel': '' }))
    await Promise.resolve()
    assert.equal(rafQueue.size, 0)

    // External DSH mutation (adding workspace w2) schedules exactly 1 rAF, injects button, then returns quiescent!
    const sec2 = new FakeElement('div', { className: 'groupSection' })
    const row2 = new FakeElement('div', { 'data-row-key': 'workspace:w2' })
    row2.append(new FakeElement('span', { className: 'rowActions' }))
    sec2.append(row2)
    tree.append(sec2)
    await Promise.resolve()
    assert.equal(rafQueue.size, 1)
    for (const [id, fn] of [...rafQueue.entries()]) { rafQueue.delete(id); fn() }
    await Promise.resolve()
    assert.equal(rafQueue.size, 0)
    assert.ok(row2.querySelector('[data-runtime-pinned-project-button]'))
    assert.equal(listArea.querySelectorAll('[data-runtime-pinned-host]').length, 1)
    assert.equal(rafScheduled, 1)
    cleanup()
  } finally {
    FakeElement.prototype.append = origAppend
    FakeElement.prototype.prepend = origPrepend
    FakeElement.prototype.setAttribute = origSetAttr
    FakeElement.prototype.removeAttribute = origRemoveAttr
  }
})

test('mounts above sidebar.workspaces in regionArea and hides entire HoverCard-wrapped groupSection cleanly', () => {
  const { document, localStorage } = createFakeDom({
    'dsh.tune.sidebar-pinned.v1': JSON.stringify({ projects: ['w1'], order: ['workspace:w1', 'session:s2'], expanded: { w1: true } }),
  })
  const regionArea = new FakeElement('div', { className: 'regionArea' })
  const slotWrap = new FakeElement('div', { 'data-slot': 'sidebar.workspaces' })
  const root = new FakeElement('div', { className: 'root' })
  const header = new FakeElement('div', { 'data-sidebar-workspace-header': '' })
  const listArea = new FakeElement('div', { 'data-sidebar-list-area': '' }, { top: 36, bottom: 400, left: 0, right: 240, width: 240, height: 364 })
  const tree = new FakeElement('div', { role: 'tree' })

  // Exact real DSH DOM: .groupSection > span(HoverCard) > div[data-row-key="workspace:w1"] + span(HoverCard) > div[data-row-key="session:..."]
  const w1Sec = new FakeElement('div', { className: 'groupSection' }, { top: 40, bottom: 140, left: 0, right: 240, width: 240, height: 100 })
  const w1Hover = new FakeElement('span', { className: 'hoverRoot' })
  const w1Row = new FakeElement('div', { 'data-row-key': 'workspace:w1' })
  w1Row.append(new FakeElement('span', { className: 'rowActions' }))
  w1Hover.append(w1Row)
  const w1S1Hover = new FakeElement('span', { className: 'hoverRoot' })
  const w1S1Row = new FakeElement('div', { 'data-row-key': 'session:s1' })
  w1S1Hover.append(w1S1Row)
  const w1Overflow = new FakeElement('button', { 'data-row-key': 'overflow:w1' })
  w1Sec.append(w1Hover, w1S1Hover, w1Overflow)

  const w2Sec = new FakeElement('div', { className: 'groupSection' }, { top: 144, bottom: 220, left: 0, right: 240, width: 240, height: 76 })
  const w2Hover = new FakeElement('span', { className: 'hoverRoot' })
  const w2Row = new FakeElement('div', { 'data-row-key': 'workspace:w2' })
  w2Row.append(new FakeElement('span', { className: 'rowActions' }))
  w2Hover.append(w2Row)
  const w2S2Hover = new FakeElement('span', { className: 'hoverRoot' })
  const w2S2Row = new FakeElement('div', { 'data-row-key': 'session:s2' })
  w2S2Hover.append(w2S2Row)
  w2Sec.append(w2Hover, w2S2Hover)

  const w3Sec = new FakeElement('div', { className: 'groupSection' }, { top: 224, bottom: 300, left: 0, right: 240, width: 240, height: 76 })
  const w3Hover = new FakeElement('span', { className: 'hoverRoot' })
  const w3Row = new FakeElement('div', { 'data-row-key': 'workspace:w3' })
  w3Row.append(new FakeElement('span', { className: 'rowActions' }))
  w3Hover.append(w3Row)
  w3Sec.append(w3Hover)

  tree.append(w1Sec, w2Sec, w3Sec)
  listArea.append(tree)
  root.append(header, listArea)
  slotWrap.append(root)
  regionArea.append(slotWrap)
  document.body.append(regionArea)

  const stateVals = []
  const refVals = []
  let effects = []
  let idxState = 0
  let idxRef = 0
  let registered = null
  const panelEl = new FakeElement('div', { 'data-runtime-pinned-panel': '' }, { top: 0, bottom: 96, left: 0, right: 240, width: 240, height: 96 })
  panelEl.append(
    new FakeElement('div', { 'data-runtime-pinned-entry': 'workspace:w1' }),
    new FakeElement('div', { 'data-runtime-pinned-entry': 'session:s2' }),
  )

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(init) {
      const i = idxState++
      if (!(i in stateVals)) stateVals[i] = typeof init === 'function' ? init() : init
      return [stateVals[i], (v) => { stateVals[i] = typeof v === 'function' ? v(stateVals[i]) : v }]
    },
    useRef(init) {
      const i = idxRef++
      if (!(i in refVals)) refVals[i] = { current: init }
      return refVals[i]
    },
    useEffect(fn) { effects.push(fn) },
  }
  const ReactDOM = { createPortal: (node, container) => ({ portal: true, node, container }) }
  const { mod } = loadClientModule({ document, localStorage }, React, ReactDOM)
  const calls = []
  const workspacesSnap = {
    phase: 'ready',
    items: [
      { workspaceId: 'w1', title: 'One', path: '/home/u/1', sessionIds: ['s1'] },
      { workspaceId: 'w2', title: 'Two', path: '/home/u/2', sessionIds: ['s2'] },
      { workspaceId: 'w3', title: 'Three', path: '/mnt/c/Work', sessionIds: [] },
    ],
    pinnedSessionIds: ['s2'],
    archivedSessionIds: [],
  }
  mod.apply({
    effect(fn) { return fn() },
    slots: { register(opts, comp) { registered = { opts, comp }; return () => {} }, inject(_n, fn) { fn() } },
    workspaces: {
      list: { getSnapshot: () => workspacesSnap, subscribe: () => () => {} },
      insertBefore(src, before) { calls.push([src, before]); return Promise.resolve() },
    },
    sessions: { list: { getSnapshot: () => ({ ids: ['s1', 's2'], byId: {} }), subscribe: () => () => {} } },
    uiWorkspace: { openSession() {}, startSession() {} },
  })

  const injected = registered.opts.inject()
  const renderHost = () => {
    idxState = 0; idxRef = 0; effects = []
    registered.comp(injected)
    for (const fn of effects) fn()
  }
  renderHost()

  // Host mounts inside regionArea directly BEFORE [data-slot="sidebar.workspaces"] (above "项目" header).
  assert.equal(regionArea.firstElementChild.hasAttribute('data-runtime-pinned-host'), true)
  assert.equal(regionArea.firstElementChild.nextElementSibling, slotWrap)

  // Mount panel with real geometry and sync again.
  regionArea.firstElementChild.append(panelEl)
  refVals[0].current = panelEl
  renderHost()

  // Entire HoverCard-wrapped w1 groupSection (NOT just the HoverCard span!) is hidden -> zero duplicate workspace/sessions below!
  assert.equal(w1Sec.getAttribute('data-runtime-pinned-hidden'), 'section')
  assert.equal(w1Hover.hasAttribute('data-runtime-pinned-hidden'), false)
  // Standalone pinned session s2 hides its HoverCard wrapper span cleanly -> zero phantom gap + zero-frame CSS rule!
  assert.equal(w2S2Hover.getAttribute('data-runtime-pinned-hidden'), 'session')
  const hideStyle = document.querySelector('[data-runtime-tuning-pinned-hide-css]')
  assert.ok(hideStyle && hideStyle.textContent.includes('[data-sidebar-list-area] span:has(> [data-row-key="session:s2"])'))
  // Unpinned workspaces remain visible.
  assert.equal(w2Sec.hasAttribute('data-runtime-pinned-hidden'), false)
  assert.equal(w3Sec.hasAttribute('data-runtime-pinned-hidden'), false)

  // Drag repair resolves HoverCard-wrapped workspace rows to their real .groupSection!
  const makeEv = (target, clientY) => ({
    target, clientY, dataTransfer: { dropEffect: '' },
    preventDefault() {}, stopPropagation() {},
  })
  document.emit('dragstart', makeEv(w2Row, 150))
  document.emit('dragover', makeEv(w3Row, 290))
  assert.equal(w3Sec.getAttribute('data-runtime-workspace-drop'), 'after')
  document.emit('drop', makeEv(w3Row, 290))
  assert.deepEqual(calls, [['w2', undefined]])
})

test('findWorkspaceViewKey picks highest dsh.workspace.view.v<N> key and stays in parity with client.js', () => {
  const mkStorage = (keys) => ({
    length: keys.length,
    key: (i) => keys[i] ?? null,
    getItem: () => null,
    setItem: () => {},
  })
  assert.equal(findWorkspaceViewKey(mkStorage([])), 'dsh.workspace.view.v5')
  assert.equal(findWorkspaceViewKey(mkStorage(['dsh.workspace.view.v4', 'dsh.workspace.view.v6', 'dsh.workspace.view.v5'])), 'dsh.workspace.view.v6')
  assert.equal(findWorkspaceViewKey(mkStorage(['dsh.workspace.view.v10', 'dsh.workspace.view.v2'])), 'dsh.workspace.view.v10')

  const clientSrc = readFileSync(join(process.cwd(), 'ui-sidebar-pinned', 'client.js'), 'utf8')
  let loaded
  const lsKeys = ['dsh.workspace.view.v5', 'dsh.workspace.view.v7']
  const sandbox = {
    window: { __ModuleLoader__: { load(spec) { loaded = spec.factory(() => ({ createElement: () => null })) } } },
    localStorage: mkStorage(lsKeys),
    console, Map, Set, Object, Array, Number, String, Boolean, JSON, Math, RegExp, Date, Error,
  }
  vm.runInNewContext(clientSrc, sandbox, { filename: 'ui-sidebar-pinned/client.js' })
  const client = loaded.__internal
  assert.equal(client.findWorkspaceViewKey(), 'dsh.workspace.view.v7')

  // Parity checks between plugins/sidebar-pinned.mjs and ui-sidebar-pinned/client.js
  const plain = (v) => JSON.parse(JSON.stringify(v))
  const raw = { projects: ['p1', 'p2', 'p1'], order: ['session:s1', 'workspace:p1'], expanded: { p1: false } }
  assert.deepEqual(plain(client.normalizePinnedState(raw)), plain(normalizePinnedState(raw)))
  assert.deepEqual(plain(client.reconcilePinnedOrder(raw, ['s1', 's2'], ['p1'])), plain(reconcilePinnedOrder(raw, ['s1', 's2'], ['p1'])))
  assert.deepEqual(plain(client.toggleProjectState(raw, 'p3')), plain(toggleProject(raw, 'p3')))
  assert.deepEqual(plain(client.toggleProjectExpandedState(raw, 'p1')), plain(toggleProjectExpanded(raw, 'p1')))
  assert.deepEqual(plain(client.reorderPinnedEntries(['workspace:p1', 'session:s1', 'workspace:p2'], 'workspace:p2', 'workspace:p1', 'before')),
    plain(reorderPinnedEntries(['workspace:p1', 'session:s1', 'workspace:p2'], 'workspace:p2', 'workspace:p1', 'before')))
  for (const p of ['C:\\Code\\App', '\\\\wsl.localhost\\Ubuntu\\home\\u\\repo', '/mnt/c/Users/u/repo', '/home/u/repo']) {
    assert.deepEqual(plain(client.normalizePathInfo(p)), plain(normalizePathInfo(p)))
  }
  const workspaces = [
    { workspaceId: 'w1', path: '/home/u/projects' },
    { workspaceId: 'w2', path: '/home/u/projects/a' },
    { workspaceId: 'w3', path: '/home/u/projects/b' },
    { workspaceId: 'w4', path: 'C:\\code\\win' },
  ]
  assert.deepEqual(
    plain(client.workspaceDropPlan(workspaces, 'w2', 'w3', 'after', { nested: true })),
    plain(workspaceDropPlan(workspaces, 'w2', 'w3', 'after', { nested: true })),
  )
})
