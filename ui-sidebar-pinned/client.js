window.__ModuleLoader__.load({
  id: '@herenfor/dsh-tune-sidebar-pinned',
  factory: (require) => {
    const exports = {}
    const React = require('react')
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch {}
    let Primitives = null
    try { Primitives = require('@deepseek-ai/dsh-client-ui-primitives') } catch {}
    const h = React.createElement

    const PINNED_STORAGE_KEY = 'dsh.tune.sidebar-pinned.v1'
    const PINNED_COLLAPSED_KEY = 'dsh.tune.sidebar-pinned.collapsed.v1'
    const VIEW_STORAGE_KEY_RE = /^dsh\.workspace\.view\.v(\d+)$/
    const DEFAULT_VIEW_STORAGE_KEY = 'dsh.workspace.view.v5'

    const findWorkspaceViewKey = () => {
      if (typeof localStorage === 'undefined') return DEFAULT_VIEW_STORAGE_KEY
      let bestKey = DEFAULT_VIEW_STORAGE_KEY
      let bestVersion = -1
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          const match = typeof k === 'string' ? VIEW_STORAGE_KEY_RE.exec(k) : null
          if (!match) continue
          const ver = Number(match[1])
          if (Number.isFinite(ver) && ver > bestVersion) { bestVersion = ver; bestKey = k }
        }
      } catch {}
      return bestKey
    }
    const DEFAULT_WORKSPACE_DIRECTORY = 'default-workspace'
    const SESSION_WATERMARK_BASE = 5
    const SESSION_WATERMARK_STEP = 5
    const PINNED_DRAG_MIME = 'application/x-dsh-sidebar-pinned'
    const EMPTY_PINNED_STATE = Object.freeze({ projects: [], order: [], expanded: {} })
    const EMPTY_WORKSPACES = Object.freeze({ items: [], pinnedSessionIds: [], archivedSessionIds: [] })
    const EMPTY_SESSIONS = Object.freeze({ ids: [], byId: {} })
    const EMPTY_STATUS = new Map()

    const splitKey = (key) => {
      const separator = typeof key === 'string' ? key.indexOf(':') : -1
      return separator < 0 ? ['', String(key || '')] : [key.slice(0, separator), key.slice(separator + 1)]
    }

    const emptyPinnedState = () => ({ projects: [], order: [], expanded: {} })

    const normalizePinnedState = (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyPinnedState()
      const projects = Array.isArray(raw.projects)
        ? [...new Set(raw.projects.filter(v => typeof v === 'string' && v.length > 0))]
        : []
      const order = Array.isArray(raw.order)
        ? [...new Set(raw.order.filter(v => typeof v === 'string' && v.length > 0))]
        : []
      const expanded = {}
      if (raw.expanded && typeof raw.expanded === 'object' && !Array.isArray(raw.expanded)) {
        for (const [key, value] of Object.entries(raw.expanded)) {
          if (typeof key === 'string' && key.length > 0 && typeof value === 'boolean') expanded[key] = value
        }
      }
      return { projects, order, expanded }
    }

    const sameArray = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
    const sameRecord = (a, b) => {
      const ka = Object.keys(a)
      const kb = Object.keys(b)
      return ka.length === kb.length && ka.every(k => a[k] === b[k])
    }
    const samePinnedState = (a, b) =>
      sameArray(a.projects, b.projects) && sameArray(a.order, b.order) && sameRecord(a.expanded, b.expanded)

    const reconcilePinnedOrder = (state, sessionIds, workspaceIds, options = {}) => {
      const ready = options.ready !== false
      const normalized = normalizePinnedState(state)
      const validWorkspaceSet = new Set(Array.isArray(workspaceIds) ? workspaceIds : [])
      const validSessionList = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).filter(id => typeof id === 'string' && id.length > 0))]
      const projects = ready
        ? normalized.projects.filter(id => validWorkspaceSet.has(id))
        : [...normalized.projects]
      const validKeys = new Set([
        ...projects.map(id => `workspace:${id}`),
        ...validSessionList.map(id => `session:${id}`),
      ])
      const order = ready
        ? normalized.order.filter(key => validKeys.has(key))
        : normalized.order.filter(key => key.startsWith('workspace:') || key.startsWith('session:'))
      const known = new Set(order)
      for (const id of projects) {
        const key = `workspace:${id}`
        if (!known.has(key)) { order.push(key); known.add(key) }
      }
      for (const id of validSessionList) {
        const key = `session:${id}`
        if (!known.has(key)) { order.push(key); known.add(key) }
      }
      const projectSet = new Set(projects)
      const expanded = {}
      for (const [id, value] of Object.entries(normalized.expanded)) {
        if (!ready || projectSet.has(id)) expanded[id] = value
      }
      return { projects, order, expanded }
    }

    const toggleProjectState = (state, workspaceId) => {
      const normalized = normalizePinnedState(state)
      if (typeof workspaceId !== 'string' || workspaceId.length === 0) return normalized
      const removing = normalized.projects.includes(workspaceId)
      const projects = removing
        ? normalized.projects.filter(id => id !== workspaceId)
        : [...normalized.projects, workspaceId]
      const key = `workspace:${workspaceId}`
      const order = removing
        ? normalized.order.filter(value => value !== key)
        : [key, ...normalized.order.filter(value => value !== key)]
      const expanded = { ...normalized.expanded }
      if (removing) delete expanded[workspaceId]
      else if (!(workspaceId in expanded)) expanded[workspaceId] = true
      return { projects, order, expanded }
    }

    const toggleProjectExpandedState = (state, workspaceId) => {
      const normalized = normalizePinnedState(state)
      if (typeof workspaceId !== 'string' || workspaceId.length === 0) return normalized
      const current = normalized.expanded[workspaceId] !== false
      return { ...normalized, expanded: { ...normalized.expanded, [workspaceId]: !current } }
    }

    const reorderPinnedEntries = (order, sourceKey, targetKey, half = 'before') => {
      if (!Array.isArray(order) || !sourceKey || !targetKey || sourceKey === targetKey) {
        return Array.isArray(order) ? [...order] : []
      }
      const sourceIndex = order.indexOf(sourceKey)
      const targetIndex = order.indexOf(targetKey)
      if (sourceIndex < 0 || targetIndex < 0) return [...order]
      const next = order.filter(key => key !== sourceKey)
      const insertIndex = next.indexOf(targetKey) + (half === 'after' ? 1 : 0)
      next.splice(insertIndex, 0, sourceKey)
      return next
    }

    const projectVisibleSessions = (workspace, sessionById, options = {}) => {
      const memberIds = Array.isArray(workspace?.sessionIds) ? workspace.sessionIds : []
      const byId = sessionById && typeof sessionById === 'object' ? sessionById : {}
      const pinned = new Set(Array.isArray(options.pinnedSessionIds) ? options.pinnedSessionIds : [])
      const archived = new Set(Array.isArray(options.archivedSessionIds) ? options.archivedSessionIds : [])
      const currentSessionId = options.currentSessionId
      const orderBy = options.orderBy === 'manual' ? 'manual' : 'updated'
      const manualOrder = Array.isArray(options.manualOrder) ? options.manualOrder : []
      const visible = []
      const visibleMap = new Map()
      for (const id of memberIds) {
        if (pinned.has(id) || archived.has(id)) continue
        const summary = byId[id]
        if (!summary || summary.origin === 'subagent') continue
        if (summary.blank && summary.id !== currentSessionId) continue
        visible.push(summary)
        visibleMap.set(id, summary)
      }
      const byRecency = (list) => [...list].sort((a, b) => {
        const delta = (b.updatedAt || 0) - (a.updatedAt || 0)
        return delta !== 0 ? delta : (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0))
      })
      let ordered
      if (orderBy === 'manual' && manualOrder.length > 0) {
        const seen = new Set()
        const saved = []
        for (const id of manualOrder) {
          const summary = visibleMap.get(id)
          if (!summary || seen.has(id)) continue
          seen.add(id); saved.push(summary)
        }
        ordered = [...saved, ...byRecency(visible.filter(s => !seen.has(s.id)))]
      } else {
        ordered = byRecency(visible)
      }
      const currentBlank = currentSessionId && visibleMap.get(currentSessionId)?.blank === true
        ? visibleMap.get(currentSessionId)
        : null
      return currentBlank ? [currentBlank, ...ordered.filter(s => s.id !== currentBlank.id)] : ordered
    }

    const slashPath = (path) => {
      const value = String(path ?? '')
      const windowsLike = /^[A-Za-z]:[/\\]?/.test(value) || value.startsWith('\\\\') || value.startsWith('//')
      const slashed = windowsLike ? value.replaceAll('\\', '/') : value
      return slashed === '/' ? '/' : slashed.replace(/\/+$/, '')
    }

    const normalizePathInfo = (path) => {
      const raw = slashPath(path)
      if (/^[A-Za-z]:(?:\/|$)/.test(raw)) {
        return { namespace: `drive:${raw[0].toLowerCase()}`, comparable: raw.toLowerCase() }
      }
      const wslMatch = /^\/\/(?:wsl\.localhost|wsl\$)\/([^/]+)(?:\/(.*))?$/i.exec(raw)
      if (wslMatch) {
        const distro = wslMatch[1].toLowerCase()
        return { namespace: `wsl:${distro}`, comparable: `//wsl/${distro}${wslMatch[2] ? `/${wslMatch[2]}` : ''}` }
      }
      const uncMatch = /^\/\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(raw)
      if (uncMatch) {
        const server = uncMatch[1].toLowerCase()
        const share = uncMatch[2].toLowerCase()
        return { namespace: `unc:${server}/${share}`, comparable: `//${server}/${share}${uncMatch[3] ? `/${uncMatch[3].toLowerCase()}` : ''}` }
      }
      const mntMatch = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/.exec(raw)
      if (mntMatch) {
        const drive = mntMatch[1].toLowerCase()
        return { namespace: `mnt:${drive}`, comparable: `/mnt/${drive}${mntMatch[2] ? `/${mntMatch[2].toLowerCase()}` : ''}` }
      }
      return { namespace: 'posix', comparable: raw }
    }

    const owningParentFolder = (path, parents) => {
      const child = normalizePathInfo(path)
      let owner
      let length = -1
      for (const parent of parents) {
        const root = normalizePathInfo(parent)
        if (root.namespace !== child.namespace || child.comparable === root.comparable) continue
        const prefix = root.comparable === '/' ? '/' : `${root.comparable}/`
        if (child.comparable.startsWith(prefix) && root.comparable.length > length) {
          owner = parent
          length = root.comparable.length
        }
      }
      return owner
    }

    const buildOwnerMap = (workspaces, nested) => {
      const ownerOf = new Map()
      if (!nested) {
        for (const item of workspaces) ownerOf.set(item.workspaceId, undefined)
        return ownerOf
      }
      const idByPath = new Map()
      const paths = []
      for (const item of workspaces) {
        if (typeof item.path === 'string' && item.path.length > 0 && !idByPath.has(item.path)) {
          idByPath.set(item.path, item.workspaceId)
          paths.push(item.path)
        }
      }
      for (const item of workspaces) {
        const parentPath = typeof item.path === 'string' ? owningParentFolder(item.path, paths) : undefined
        ownerOf.set(item.workspaceId, parentPath === undefined ? undefined : idByPath.get(parentPath))
      }
      return ownerOf
    }

    const isDescendantOf = (workspaceId, ancestorId, ownerOf) => {
      let cursor = ownerOf.get(workspaceId)
      const seen = new Set()
      while (cursor !== undefined && !seen.has(cursor)) {
        if (cursor === ancestorId) return true
        seen.add(cursor)
        cursor = ownerOf.get(cursor)
      }
      return false
    }

    const workspaceDropPlan = (workspaces, sourceId, targetId, half = 'before', options = {}) => {
      const items = Array.isArray(workspaces) ? workspaces : []
      const nested = Boolean(options.nested)
      const source = items.find(item => item.workspaceId === sourceId)
      const rawTarget = items.find(item => item.workspaceId === targetId)
      if (!source || !rawTarget || sourceId === targetId) return { valid: false, noOp: false }
      const ownerOf = buildOwnerMap(items, nested)
      const sourceOwner = ownerOf.get(sourceId)
      let effectiveTargetId = targetId
      if (nested && ownerOf.get(effectiveTargetId) !== sourceOwner) {
        let cursor = ownerOf.get(effectiveTargetId)
        const seen = new Set()
        let matched
        while (cursor !== undefined && !seen.has(cursor)) {
          seen.add(cursor)
          if (ownerOf.get(cursor) === sourceOwner) { matched = cursor; break }
          cursor = ownerOf.get(cursor)
        }
        if (!matched || matched === sourceId) return { valid: false, noOp: false }
        effectiveTargetId = matched
      }
      const siblings = items.filter(item => ownerOf.get(item.workspaceId) === sourceOwner)
      const sourceIndex = siblings.findIndex(item => item.workspaceId === sourceId)
      const targetIndex = siblings.findIndex(item => item.workspaceId === effectiveTargetId)
      if (sourceIndex < 0 || targetIndex < 0) return { valid: false, noOp: false }
      const insertSiblingIndex = half === 'after' ? targetIndex + 1 : targetIndex
      if (insertSiblingIndex === sourceIndex || insertSiblingIndex === sourceIndex + 1) {
        return { valid: true, noOp: true, targetId: effectiveTargetId, half }
      }
      let beforeWorkspaceId
      if (half === 'before') {
        beforeWorkspaceId = effectiveTargetId
      } else if (siblings[targetIndex + 1]) {
        beforeWorkspaceId = siblings[targetIndex + 1].workspaceId
      } else if (sourceOwner === undefined) {
        beforeWorkspaceId = undefined
      } else {
        const fullTargetIndex = items.findIndex(item => item.workspaceId === effectiveTargetId)
        for (let i = fullTargetIndex + 1; i < items.length; i++) {
          const candidateId = items[i].workspaceId
          if (candidateId === sourceId || isDescendantOf(candidateId, effectiveTargetId, ownerOf)) continue
          beforeWorkspaceId = candidateId
          break
        }
      }
      return { valid: true, noOp: false, targetId: effectiveTargetId, half, beforeWorkspaceId }
    }

    const readPinnedState = () => {
      try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(PINNED_STORAGE_KEY)
        return raw ? normalizePinnedState(JSON.parse(raw)) : emptyPinnedState()
      } catch { return emptyPinnedState() }
    }

    const savePinnedState = (state) => {
      try { localStorage?.setItem(PINNED_STORAGE_KEY, JSON.stringify(state)) } catch {}
    }

    const readViewState = () => {
      const fallback = { groupBy: 'workspace', hasExplicitGroupBy: false, orderBy: 'updated', archivedFilter: 'default', sessionOrderByAccount: {} }
      try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(findWorkspaceViewKey())
        if (!raw) return fallback
        const parsed = JSON.parse(raw)
        const data = parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object' ? parsed.state : parsed
        if (!data || typeof data !== 'object') return fallback
        const validGroup = data.groupBy === 'workspace' || data.groupBy === 'workspace-tree' || data.groupBy === 'flat'
        return {
          groupBy: validGroup ? data.groupBy : 'workspace',
          hasExplicitGroupBy: validGroup,
          orderBy: data.orderBy === 'manual' ? 'manual' : 'updated',
          archivedFilter: data.archivedFilter === 'show' || data.archivedFilter === 'only' ? data.archivedFilter : 'default',
          sessionOrderByAccount: data.sessionOrderByAccount && typeof data.sessionOrderByAccount === 'object' ? data.sessionOrderByAccount : {},
        }
      } catch { return fallback }
    }

    const createPinStore = () => {
      let state = readPinnedState()
      const listeners = new Set()
      const commit = (next, persist = true) => {
        if (samePinnedState(state, next)) return state
        state = next
        if (persist) savePinnedState(state)
        for (const listener of listeners) {
          try { listener() } catch {}
        }
        return state
      }
      return {
        getSnapshot: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
        syncFromStorage: () => commit(readPinnedState(), false),
        toggleProject: (workspaceId) => commit(toggleProjectState(state, workspaceId)),
        toggleProjectExpanded: (workspaceId) => commit(toggleProjectExpandedState(state, workspaceId)),
        setProjectExpanded: (workspaceId, value) => {
          if (typeof workspaceId !== 'string' || !workspaceId) return state
          const nextValue = Boolean(value)
          if (state.expanded[workspaceId] === nextValue) return state
          return commit({ ...state, expanded: { ...state.expanded, [workspaceId]: nextValue } })
        },
        reconcile: (sessionIds, workspaceIds, ready) => commit(reconcilePinnedOrder(state, sessionIds, workspaceIds, { ready })),
        moveEntry: (sourceKey, targetKey, half, sessionIds, workspaceIds, ready) => {
          const base = reconcilePinnedOrder(state, sessionIds, workspaceIds, { ready })
          const order = reorderPinnedEntries(base.order, sourceKey, targetKey, half)
          return commit({ projects: base.projects, order, expanded: base.expanded })
        },
      }
    }

    // Cordis guards direct property access for services outside the required inject list.
    const optionalService = (ctx, key) => typeof ctx?.get === 'function' ? ctx.get(key) : ctx?.[key]
    const getLocaleSource = ctx => optionalService(ctx, 'locale') ?? null
    const getLocaleId = (snapshot) => {
      if (typeof snapshot === 'string') return snapshot
      if (snapshot && typeof snapshot.active === 'string') return snapshot.active
      return typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : 'en'
    }
    const copyForLocale = (localeId) => {
      const zh = String(localeId || '').toLowerCase().startsWith('zh')
      return zh
        ? {
          heading: '置顶',
          pinProject: '置顶项目',
          unpinProject: '取消置顶项目',
          pinSession: '置顶会话',
          unpinSession: '取消置顶会话',
          newSession: '新建对话',
          defaultWorkspace: '默认工作区',
          newSessionTitle: '新对话',
          untitledSession: '未命名对话',
          showMore: (n) => `展开其余 ${n} 条`,
          collapse: '收起',
        }
        : {
          heading: 'Pinned',
          pinProject: 'Pin project',
          unpinProject: 'Unpin project',
          pinSession: 'Pin session',
          unpinSession: 'Unpin session',
          newSession: 'New session',
          defaultWorkspace: 'Default workspace',
          newSessionTitle: 'New session',
          untitledSession: 'Untitled session',
          showMore: (n) => `Show ${n} more`,
          collapse: 'Show less',
        }
    }

    const PIN_OUTLINE_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9.8 2.2 13.8 6.2 12.6 7.4 11.7 6.9 9 9.6 9.3 11.6 8.2 12.7 5.7 10.2 2.8 13.1 2.1 12.4 5 9.5 2.5 7 3.6 5.9 5.6 6.2 8.3 3.5 7.8 2.6 9.8 2.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'
    const PIN_FILLED_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M9.8 2.2 13.8 6.2 12.6 7.4 11.7 6.9 9 9.6 9.3 11.6 8.2 12.7 5.7 10.2 2.8 13.1 2.1 12.4 5 9.5 2.5 7 3.6 5.9 5.6 6.2 8.3 3.5 7.8 2.6 9.8 2.2Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/></svg>'

    const IconPin = ({ filled, size = 14 }) => {
      const Native = filled ? Primitives?.IconPinFillRegular : Primitives?.IconPinOutlineRegular
      if (typeof Native === 'function') return h(Native, { size })
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
      }, h('path', {
        d: 'M9.8 2.2 13.8 6.2 12.6 7.4 11.7 6.9 9 9.6 9.3 11.6 8.2 12.7 5.7 10.2 2.8 13.1 2.1 12.4 5 9.5 2.5 7 3.6 5.9 5.6 6.2 8.3 3.5 7.8 2.6 9.8 2.2Z',
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeWidth: filled ? 1.1 : 1.3,
        strokeLinejoin: 'round',
      }))
    }

    const IconFolder = ({ open }) => {
      const Native = open ? Primitives?.IconFolderOpenRegular : Primitives?.IconFolderCloseRegular
      if (typeof Native === 'function') return h(Native)
      return h('svg', {
        width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
      }, open
        ? h('path', {
          d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3H6.2L7.5 4.5H12.5A1.5 1.5 0 0 1 14 6V6.6H3.6L2.4 11.8A1 1 0 0 1 2 11V4.5ZM3.6 7.6H14.2L13 12A1.2 1.2 0 0 1 11.8 13H3.2A1 1 0 0 1 2.2 11.8L3.6 7.6Z',
          stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round',
        })
        : h('path', {
          d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3H6.3L7.6 4.5H12.5A1.5 1.5 0 0 1 14 6V11.5A1.5 1.5 0 0 1 12.5 13H3.5A1.5 1.5 0 0 1 2 11.5V4.5Z',
          stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round',
        }))
    }

    const IconChevron = ({ open }) => {
      const Native = Primitives?.IconTriangleRightFillRegular
      const style = {
        display: 'inline-flex',
        transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
        transition: 'transform 160ms var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1))',
      }
      if (typeof Native === 'function') return h('span', { style }, h(Native))
      return h('svg', {
        width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none', 'aria-hidden': 'true', style,
      }, h('path', { d: 'M3 2L7.5 5L3 8V2Z', fill: 'currentColor' }))
    }

    const IconPlus = () => {
      const Native = Primitives?.IconNewChatOutlineRegular
      if (typeof Native === 'function') return h(Native, { size: 14 })
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
      }, h('path', {
        d: 'M8 3.2V12.8M3.2 8H12.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round',
      }))
    }

    const PINNED_CSS_TEXT = [
      '[data-runtime-pinned-host]{flex:none;display:block;width:100%;box-sizing:border-box}',
      '[data-runtime-pinned-panel]{display:flex;flex-direction:column;padding:0;margin:0 0 6px;color:var(--dsw-alias-label-primary,inherit);box-sizing:border-box}',
      '[data-runtime-pinned-heading]{appearance:none;-webkit-appearance:none;display:flex;align-items:center;gap:4px;width:100%;height:36px;margin:0;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent!important;box-shadow:none;outline:none;padding:0 8px 0 var(--dsh-sidebar-row-padding,12px);font-family:inherit;font-size:14px;line-height:20px;font-weight:400;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.8));cursor:pointer;text-align:left;user-select:none;box-sizing:border-box;transition:color 140ms var(--ds-ease-in-out,ease)}',
      '[data-runtime-pinned-heading]:hover{color:var(--dsw-alias-label-secondary,inherit)}',
      '[data-runtime-pinned-heading]:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#3b82f6));outline-offset:-2px}',
      '[data-runtime-pinned-heading-chevron]{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;opacity:0;transition:opacity 140ms var(--ds-ease-in-out,ease)}',
      '[data-runtime-pinned-heading]:hover [data-runtime-pinned-heading-chevron],[data-runtime-pinned-heading][aria-expanded="false"] [data-runtime-pinned-heading-chevron]{opacity:.75}',
      '[data-runtime-pinned-heading-count]{margin-left:auto;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.75))}',
      '[data-runtime-pinned-collapse]{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows 180ms var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)),opacity 150ms var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1))}',
      '[data-runtime-pinned-collapse][data-open="true"]{grid-template-rows:1fr;opacity:1}',
      '[data-runtime-pinned-collapse][data-open="false"]{pointer-events:none}',
      '[data-runtime-pinned-collapse-inner]{min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:2px;transform:translateY(-4px);transition:transform 180ms var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1))}',
      '[data-runtime-pinned-collapse][data-open="true"]>[data-runtime-pinned-collapse-inner]{transform:translateY(0)}',
      '[data-runtime-pinned-entry]>[data-runtime-pinned-collapse][data-open="true"]{margin-top:2px}',
      '[data-runtime-pinned-entry]{position:relative;display:flex;flex-direction:column}',
      '[data-runtime-pinned-entry]+[data-runtime-pinned-entry][data-entry-kind="workspace"],[data-runtime-pinned-entry][data-entry-kind="workspace"]+[data-runtime-pinned-entry]{margin-top:2px}',
      '[data-runtime-pinned-row]{display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);height:32px;min-width:0;border:0;border-inline:var(--dsh-sidebar-paint-inset,3px) solid transparent;border-radius:var(--dsw-radius-md,8px);background:transparent;background-clip:padding-box;box-sizing:border-box;padding:0 8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px));color:var(--dsw-alias-label-primary,inherit);font-size:14px;line-height:20px;cursor:pointer;user-select:none;transition:background-color 120ms ease}',
      '[data-runtime-pinned-row]:hover,[data-runtime-pinned-row][data-selected="true"]{background-color:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}',
      '[data-runtime-pinned-row][data-archived="true"]{opacity:.6}',
      '[data-runtime-pinned-row][data-dragging="true"]{opacity:.45}',
      '[data-runtime-pinned-slot]{flex:none;width:16px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.75))}',
      '[data-runtime-pinned-slot][data-active="true"]{color:var(--dsw-alias-state-business-primary,#3b82f6)}',
      '[data-runtime-pinned-row][data-kind="workspace"] [data-runtime-pinned-chevron]{display:none}',
      '@media(hover:hover){[data-runtime-pinned-row][data-kind="workspace"]:hover [data-runtime-pinned-folder]{display:none}[data-runtime-pinned-row][data-kind="workspace"]:hover [data-runtime-pinned-chevron]{display:inline-flex}}',
      '[data-runtime-pinned-title]{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '[data-runtime-pinned-badge]{flex:none;max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.8))}',
      '[data-runtime-pinned-actions]{flex:none;display:inline-flex;align-items:center;gap:2px;margin-left:auto}',
      '@media(hover:hover){[data-runtime-pinned-row] [data-runtime-pinned-actions]{display:none}[data-runtime-pinned-row]:hover [data-runtime-pinned-actions],[data-runtime-pinned-row]:focus-within [data-runtime-pinned-actions]{display:inline-flex}[data-runtime-pinned-row]:hover [data-runtime-pinned-badge]{display:none}}',
      '[data-runtime-pinned-btn],[data-runtime-pinned-project-button]{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '[data-runtime-pinned-btn]:hover,[data-runtime-pinned-project-button]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,inherit)}',
      '[data-runtime-pinned-project-button][data-pinned="true"]{color:var(--dsw-alias-state-business-primary,#3b82f6)}',
      '[data-runtime-pinned-overflow]{width:100%;height:28px;border:0;border-radius:var(--dsw-radius-sm,6px);padding:0 8px 0 calc(var(--dsh-sidebar-row-padding,12px) + 16px + var(--dsh-sidebar-label-gap,6px));background:transparent;cursor:pointer;text-align:left;font-size:12px;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.8))}',
      '[data-runtime-pinned-overflow]:hover{color:var(--dsw-alias-label-secondary,inherit)}',
      '[data-runtime-pinned-dot]{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#3b82f6)}',
      '[data-runtime-pinned-dot][data-state="running"]{animation:dsh-tune-pin-pulse 1.4s ease-in-out infinite}',
      '[data-runtime-pinned-dot][data-state="pending"]{background:var(--dsw-alias-state-warning-primary,#f59e0b)}',
      '@keyframes dsh-tune-pin-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.85)}}',
      '[data-runtime-pinned-hidden]{display:none!important}',
      '[data-runtime-pinned-drop="before"]::before,[data-runtime-pinned-drop="after"]::after,[data-runtime-workspace-drop="before"]::before,[data-runtime-workspace-drop="after"]::after{content:"";position:absolute;z-index:2;left:0;right:0;height:12px;pointer-events:none;background:linear-gradient(55deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary,#3b82f6) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 0/5px 7px no-repeat,linear-gradient(125deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary,#3b82f6) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 5px/5px 7px no-repeat,linear-gradient(var(--dsw-alias-state-business-primary,#3b82f6) 0 0) 4px 5px/calc(100% - 4px) 2px no-repeat}',
      '[data-runtime-pinned-drop="before"]::before{top:-6px}[data-runtime-pinned-drop="after"]::after{bottom:-6px}',
      '[data-runtime-workspace-drop="before"]::before{top:-8px}[data-runtime-workspace-drop="after"]::after{bottom:-8px}',
      '@media(prefers-reduced-motion:reduce){[data-runtime-pinned-collapse],[data-runtime-pinned-collapse-inner],[data-runtime-pinned-heading],[data-runtime-pinned-heading-chevron],[data-runtime-pinned-row]{transition:none}[data-runtime-pinned-dot][data-state="running"]{animation:none}}',
    ].join('')

    const injectStyle = () => {
      if (typeof document === 'undefined' || !document.head) return
      let style = document.querySelector('[data-runtime-tuning-pinned-css]')
      if (!style) {
        style = document.createElement('style')
        style.dataset.runtimeTuningPinnedCss = ''
        document.head.appendChild(style)
      }
      if (style.textContent !== PINNED_CSS_TEXT) style.textContent = PINNED_CSS_TEXT
    }

    const syncHideStyle = (sessionIds) => {
      if (typeof document === 'undefined' || !document.head) return
      let style = document.querySelector('[data-runtime-tuning-pinned-hide-css]')
      if (!sessionIds || sessionIds.size === 0) {
        if (style && style.textContent !== '') style.textContent = ''
        return
      }
      const selectors = []
      for (const id of sessionIds) {
        const key = JSON.stringify(`session:${id}`)
        selectors.push(
          `[data-sidebar-list-area] [data-row-key=${key}]`,
          `[data-sidebar-list-area] span:has(> [data-row-key=${key}])`,
        )
      }
      const text = `${selectors.join(',')}{display:none!important}`
      if (!style) {
        style = document.createElement('style')
        style.dataset.runtimeTuningPinnedHideCss = ''
        document.head.appendChild(style)
      }
      if (style.textContent !== text) style.textContent = text
    }

    const useObservable = (source, fallback) => {
      if (typeof React.useSyncExternalStore === 'function') {
        const subscribe = typeof React.useCallback === 'function'
          ? React.useCallback(
            (listener) => (source && typeof source.subscribe === 'function' ? source.subscribe(listener) : () => {}),
            [source],
          )
          : (listener) => (source && typeof source.subscribe === 'function' ? source.subscribe(listener) : () => {})
        const getSnapshot = () => (source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : fallback)
        return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      }
      const read = () => (source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : fallback)
      const [value, setValue] = React.useState(read)
      React.useEffect(() => {
        if (!source || typeof source.subscribe !== 'function') return undefined
        setValue(read())
        return source.subscribe(() => setValue(read()))
      }, [source])
      return value
    }

    const sessionStateKind = (summary, status) => {
      if (status?.pendingInteraction) return 'pending'
      if (status?.running === true || (status?.running === undefined && summary?.running === true)) return 'running'
      if (status?.completionUnread) return 'unread'
      return 'idle'
    }

    const workspaceDisplayTitle = (workspace, t) => {
      if (!workspace) return ''
      if (workspace.title === DEFAULT_WORKSPACE_DIRECTORY) return t.defaultWorkspace
      return workspace.title || workspace.workspaceId
    }

    const watermarkSlice = (rows, limit, currentSessionId) => {
      if (rows.length <= limit) return { rows, hiddenCount: 0 }
      const sliced = rows.slice(0, limit)
      if (currentSessionId && !sliced.some(r => r.id === currentSessionId)) {
        const active = rows.find(r => r.id === currentSessionId)
        if (active) sliced.push(active)
      }
      return { rows: sliced, hiddenCount: Math.max(0, rows.length - sliced.length) }
    }

    function PinnedSection({
      panelRef, entries, pinnedState, workspaceById, workspaceBySessionId, sessionById,
      pinnedSessions, archivedSessions, currentSessionId, statusMap, viewState, t,
      openSession, startSession, toggleSession, toggleProject, toggleProjectExpanded,
      setProjectExpanded, moveEntry, getTriggerProps,
    }) {
      const [watermarks, setWatermarks] = React.useState({})
      const [sectionCollapsed, setSectionCollapsed] = React.useState(() => {
        try { return typeof localStorage !== 'undefined' && localStorage.getItem(PINNED_COLLAPSED_KEY) === '1' } catch { return false }
      })
      const [dragOver, setDragOver] = React.useState(null)
      const [dragSource, setDragSource] = React.useState(null)
      const dragSourceRef = React.useRef(null)
      const archivedSet = new Set(archivedSessions)
      const activeArchivedFilter = viewState.archivedFilter === 'show' ? [] : archivedSessions
      const toggleSectionCollapsed = () => {
        setSectionCollapsed(prev => {
          const next = !prev
          try { localStorage?.setItem(PINNED_COLLAPSED_KEY, next ? '1' : '0') } catch {}
          return next
        })
      }

      const beginDrag = (event, key) => {
        event.stopPropagation()
        dragSourceRef.current = key
        setDragSource(key)
        setDragOver(null)
        try {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(PINNED_DRAG_MIME, key)
          event.dataTransfer.setData('text/plain', key)
        } catch {}
      }
      const endDrag = () => {
        dragSourceRef.current = null
        setDragSource(null)
        setDragOver(null)
      }
      const computeHalf = (event) => {
        const rect = event.currentTarget?.getBoundingClientRect?.()
        if (!rect || rect.height <= 0) return 'before'
        return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      }
      const handleDragOver = (event, targetKey) => {
        const sourceKey = dragSourceRef.current
        if (!sourceKey) return
        event.preventDefault()
        event.stopPropagation()
        if (sourceKey === targetKey) {
          if (dragOver !== null) setDragOver(null)
          return
        }
        const half = computeHalf(event)
        try { event.dataTransfer.dropEffect = 'move' } catch {}
        if (!dragOver || dragOver.key !== targetKey || dragOver.half !== half) {
          setDragOver({ key: targetKey, half })
        }
      }
      const handleDrop = (event, targetKey) => {
        const sourceKey = dragSourceRef.current || (() => {
          try { return event.dataTransfer.getData(PINNED_DRAG_MIME) } catch { return '' }
        })()
        if (!sourceKey) return
        event.preventDefault()
        event.stopPropagation()
        const half = computeHalf(event)
        endDrag()
        if (sourceKey !== targetKey) moveEntry(sourceKey, targetKey, half)
      }

      return h('div', {
        ref: panelRef,
        'data-runtime-pinned-panel': '',
        'data-runtime-pinned-collapsed': sectionCollapsed ? 'true' : undefined,
        'data-runtime-pinned-keys': entries.join('\0'),
        role: 'region',
        'aria-label': t.heading,
        onDragLeave: (event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(null)
        },
      },
      h('button', {
        type: 'button',
        'data-runtime-pinned-heading': '',
        'aria-expanded': !sectionCollapsed,
        onClick: toggleSectionCollapsed,
      },
      h('span', null, t.heading),
      h('span', { 'data-runtime-pinned-heading-chevron': '' }, h(IconChevron, { open: !sectionCollapsed })),
      sectionCollapsed && h('span', { 'data-runtime-pinned-heading-count': '' }, String(entries.length))),
      h('div', {
        'data-runtime-pinned-collapse': '',
        'data-open': !sectionCollapsed ? 'true' : 'false',
        'aria-hidden': sectionCollapsed || undefined,
      },
      h('div', { 'data-runtime-pinned-collapse-inner': '' },
      entries.map(key => {
        const [kind, id] = splitKey(key)
        const dropHalf = dragOver && dragOver.key === key ? dragOver.half : undefined
        if (kind === 'workspace') {
          const workspace = workspaceById.get(id)
          if (!workspace) return null
          const label = workspaceDisplayTitle(workspace, t)
          const expanded = pinnedState.expanded[id] !== false
          const allSessions = projectVisibleSessions(workspace, sessionById, {
            pinnedSessionIds: pinnedSessions,
            archivedSessionIds: activeArchivedFilter,
            currentSessionId,
            orderBy: viewState.orderBy,
            manualOrder: viewState.sessionOrderByAccount[id],
          })
          const containsCurrent = allSessions.some(s => s.id === currentSessionId)
          const limit = watermarks[id] ?? SESSION_WATERMARK_BASE
          const { rows: visibleRows, hiddenCount } = watermarkSlice(allSessions, limit, currentSessionId)
          const canCollapse = limit > SESSION_WATERMARK_BASE && allSessions.length > SESSION_WATERMARK_BASE
          const menuProps = getTriggerProps({
            kind: 'workspace',
            value: { workspaceId: id, path: workspace.path || '', displayTitle: label },
          })
          return h('div', {
            key,
            'data-runtime-pinned-entry': key,
            'data-entry-kind': 'workspace',
            'data-runtime-pinned-drop': dropHalf,
            onDragOver: (event) => handleDragOver(event, key),
            onDrop: (event) => handleDrop(event, key),
          },
          h('div', {
            ...menuProps,
            'data-runtime-pinned-row': '',
            'data-kind': 'workspace',
            'data-dragging': dragSource === key ? 'true' : undefined,
            role: 'treeitem',
            'aria-expanded': expanded,
            draggable: true,
            onClick: () => toggleProjectExpanded(id),
            onDragStart: (event) => beginDrag(event, key),
            onDragEnd: endDrag,
          },
          h('span', { 'data-runtime-pinned-slot': '', 'data-runtime-pinned-folder': '', 'data-active': containsCurrent ? 'true' : undefined }, h(IconFolder, { open: expanded })),
          h('span', { 'data-runtime-pinned-slot': '', 'data-runtime-pinned-chevron': '' }, h(IconChevron, { open: expanded })),
          h('span', { 'data-runtime-pinned-title': '' }, label),
          h('span', { 'data-runtime-pinned-actions': '' },
            h('button', {
              type: 'button', 'data-runtime-pinned-btn': '', title: t.newSession, 'aria-label': t.newSession,
              onClick: (event) => { event.stopPropagation(); setProjectExpanded(id, true); startSession(id) },
            }, h(IconPlus)),
            h('button', {
              type: 'button', 'data-runtime-pinned-btn': '', title: t.unpinProject, 'aria-label': t.unpinProject,
              onClick: (event) => { event.stopPropagation(); toggleProject(id) },
            }, h(IconPin, { filled: true })))),
          visibleRows.length > 0 && h('div', {
            'data-runtime-pinned-collapse': '',
            'data-open': expanded ? 'true' : 'false',
            'aria-hidden': !expanded || undefined,
          },
          h('div', { 'data-runtime-pinned-collapse-inner': '' },
            visibleRows.map(summary => {
              const title = summary.blank ? t.newSessionTitle : (summary.displayTitle || summary.title || t.untitledSession)
              const selected = summary.id === currentSessionId
              const archived = archivedSet.has(summary.id)
              const stateKind = archived ? 'idle' : sessionStateKind(summary, statusMap?.get?.(summary.id))
              const sessionMenuProps = summary.blank ? {} : getTriggerProps({
                kind: 'session', value: { sessionId: summary.id, displayTitle: summary.displayTitle || summary.title || '' },
              })
              return h('div', {
                ...sessionMenuProps,
                key: `child:${summary.id}`,
                'data-runtime-pinned-row': '',
                'data-kind': 'session',
                'data-child': 'true',
                'data-selected': selected ? 'true' : undefined,
                'data-archived': archived ? 'true' : undefined,
                role: 'treeitem',
                'aria-selected': selected,
                onClick: () => { if (!archived) openSession(summary.id) },
              },
              h('span', { 'data-runtime-pinned-slot': '' }, stateKind !== 'idle' && h('span', { 'data-runtime-pinned-dot': '', 'data-state': stateKind })),
              h('span', { 'data-runtime-pinned-title': '' }, title),
              !archived && !summary.blank && h('span', { 'data-runtime-pinned-actions': '' },
                h('button', {
                  type: 'button', 'data-runtime-pinned-btn': '', title: t.pinSession, 'aria-label': t.pinSession,
                  onClick: (event) => { event.stopPropagation(); toggleSession(summary.id) },
                }, h(IconPin, { filled: false }))))
            }),
            (hiddenCount > 0 || canCollapse) && h('button', {
              type: 'button', 'data-runtime-pinned-overflow': '',
              onClick: () => setWatermarks(prev => ({
                ...prev,
                [id]: hiddenCount > 0 ? (prev[id] ?? SESSION_WATERMARK_BASE) + SESSION_WATERMARK_STEP : SESSION_WATERMARK_BASE,
              })),
            }, hiddenCount > 0 ? t.showMore(hiddenCount) : t.collapse))))
        }

        const summary = sessionById[id]
        const archived = archivedSet.has(id)
        if (archived && viewState.archivedFilter !== 'show') return null
        const title = summary?.blank ? t.newSessionTitle : (summary?.displayTitle || summary?.title || id)
        const selected = id === currentSessionId
        const ownerWorkspace = workspaceBySessionId.get(id)
        const ownerLabel = ownerWorkspace ? workspaceDisplayTitle(ownerWorkspace, t) : ''
        const stateKind = archived ? 'idle' : sessionStateKind(summary, statusMap?.get?.(id))
        const menuProps = summary?.blank ? {} : getTriggerProps({
          kind: 'session', value: { sessionId: id, displayTitle: summary?.displayTitle || summary?.title || '' },
        })
        return h('div', {
          key,
          'data-runtime-pinned-entry': key,
          'data-entry-kind': 'session',
          'data-runtime-pinned-drop': dropHalf,
          onDragOver: (event) => handleDragOver(event, key),
          onDrop: (event) => handleDrop(event, key),
        },
        h('div', {
          ...menuProps,
          'data-runtime-pinned-row': '',
          'data-kind': 'session',
          'data-selected': selected ? 'true' : undefined,
          'data-archived': archived ? 'true' : undefined,
          'data-dragging': dragSource === key ? 'true' : undefined,
          role: 'treeitem',
          'aria-selected': selected,
          draggable: true,
          onClick: () => { if (!archived) openSession(id) },
          onDragStart: (event) => beginDrag(event, key),
          onDragEnd: endDrag,
        },
        h('span', { 'data-runtime-pinned-slot': '' }, stateKind !== 'idle'
          ? h('span', { 'data-runtime-pinned-dot': '', 'data-state': stateKind })
          : h(IconPin, { filled: true, size: 12 })),
        h('span', { 'data-runtime-pinned-title': '' }, title),
        ownerLabel && h('span', { 'data-runtime-pinned-badge': '', title: ownerLabel }, ownerLabel),
        h('span', { 'data-runtime-pinned-actions': '' },
          h('button', {
            type: 'button', 'data-runtime-pinned-btn': '', title: t.unpinSession, 'aria-label': t.unpinSession,
            onClick: (event) => { event.stopPropagation(); toggleSession(id) },
          }, h(IconPin, { filled: true })))))
      }))))
    }

    const rowContainer = (row, stopAt) => {
      const parent = row?.parentElement
      if (parent && parent !== stopAt && parent !== document.body && parent.tagName === 'SPAN') return parent
      return row
    }

    const sectionForWorkspaceRow = (row, listArea) => {
      const holder = rowContainer(row, listArea)
      const section = holder?.parentElement
      if (!section || section === listArea || section === document.body) return null
      if (section.getAttribute?.('role') === 'tree') return null
      return section
    }

    const directWorkspaceHeader = (section) => {
      if (!section || section.tagName === 'SPAN' || !section.children) return null
      const role = section.getAttribute?.('role')
      if (role === 'tree' || role === 'group') return null
      for (const child of section.children) {
        const key = child.getAttribute?.('data-row-key')
        if (key && key.startsWith('workspace:')) return child
        if (child.tagName === 'SPAN') {
          for (const grand of child.children || []) {
            const gKey = grand.getAttribute?.('data-row-key')
            if (gKey && gKey.startsWith('workspace:')) return grand
          }
        }
      }
      return null
    }

    const isListWide = (listArea, hostEl) => {
      if (!listArea) return false
      const root = listArea.parentElement
      if (root && typeof root.className === 'string' && /(?:^|\s|_)rail(?:\s|_|$)/.test(root.className)) return false
      for (const child of listArea.children || []) {
        if (child !== hostEl) return true
      }
      return false
    }

    const isSearchActive = () => {
      if (typeof document === 'undefined') return false
      const input = document.querySelector('[data-sidebar-workspace-header] input')
      return Boolean(input && typeof input.value === 'string' && input.value.trim().length > 0)
    }

    const hasUnpinnedNestedChild = (section, renderedWorkspaces) => {
      for (const child of section.children || []) {
        if (child.getAttribute?.('role') !== 'group') continue
        for (const desc of child.querySelectorAll?.('[data-row-key^="workspace:"]') || []) {
          const id = (desc.getAttribute('data-row-key') || '').slice('workspace:'.length)
          if (id && !renderedWorkspaces.has(id)) return true
        }
      }
      return false
    }

    const clearAllHidden = () => {
      syncHideStyle(null)
      if (typeof document === 'undefined') return
      for (const node of document.querySelectorAll('[data-runtime-pinned-hidden]')) {
        node.removeAttribute('data-runtime-pinned-hidden')
      }
    }

    function PinnedPortalHost({
      pinStore, workspacesSource, sessionsSource, statusSource, localeSource,
      openSession, startSession, toggleSession, useContextMenu,
    }) {
      const pinnedState = useObservable(pinStore, EMPTY_PINNED_STATE)
      const workspaces = useObservable(workspacesSource, EMPTY_WORKSPACES) || EMPTY_WORKSPACES
      const sessions = useObservable(sessionsSource, EMPTY_SESSIONS) || EMPTY_SESSIONS
      const statusMap = useObservable(statusSource, EMPTY_STATUS) || EMPTY_STATUS
      const localeSnap = useObservable(localeSource, null)
      const contextMenuApi = typeof useContextMenu === 'function' ? useContextMenu() : null
      const getTriggerProps = (target) => (
        contextMenuApi && typeof contextMenuApi.getTriggerProps === 'function'
          ? (contextMenuApi.getTriggerProps(target) || {})
          : {}
      )

      const t = copyForLocale(getLocaleId(localeSnap))
      const panelRef = React.useRef(null)
      const hostElRef = React.useRef(null)
      const runSyncRef = React.useRef(null)
      const [hostEl, setHostEl] = React.useState(null)
      const [env, setEnv] = React.useState(() => ({
        isWide: false,
        isSearching: false,
        viewState: readViewState(),
        viewKey: '',
      }))

      const workspaceItems = Array.isArray(workspaces.items) ? workspaces.items : []
      const pinnedSessions = Array.isArray(workspaces.pinnedSessionIds) ? workspaces.pinnedSessionIds : []
      const archivedSessions = Array.isArray(workspaces.archivedSessionIds) ? workspaces.archivedSessionIds : []
      const workspaceReady = (workspaces.phase === undefined || workspaces.phase === 'ready') && workspaces.streamState !== 'loading'
      const workspaceIds = workspaceItems.map(item => item.workspaceId)
      const sessionById = sessions && sessions.byId && typeof sessions.byId === 'object' ? sessions.byId : {}
      const workspaceById = new Map(workspaceItems.map(item => [item.workspaceId, item]))
      const workspaceBySessionId = new Map()
      for (const item of workspaceItems) {
        for (const sid of item.sessionIds || []) workspaceBySessionId.set(sid, item)
      }
      const currentSessionId = Object.values(sessionById).find(s => (s?.retainedBy?.mainView ?? 0) > 0)?.id

      const effective = reconcilePinnedOrder(pinnedState, pinnedSessions, workspaceIds, { ready: workspaceReady })
      const archivedSet = new Set(archivedSessions)
      const visibleEntries = effective.order.filter(key => {
        const [kind, id] = splitKey(key)
        if (kind === 'workspace') return workspaceById.has(id) && effective.projects.includes(id)
        if (kind === 'session') {
          if (!pinnedSessions.includes(id)) return false
          if (archivedSet.has(id) && env.viewState.archivedFilter !== 'show') return false
          return true
        }
        return false
      })
      const canPortal = Boolean(ReactDOM && typeof ReactDOM.createPortal === 'function' && hostEl)
      const shouldShowPanel = canPortal && env.isWide && !env.isSearching
        && env.viewState.archivedFilter !== 'only' && visibleEntries.length > 0

      React.useEffect(() => {
        if (!workspaceReady) return
        pinStore.reconcile(pinnedSessions, workspaceIds, true)
      }, [pinStore, workspaceReady, pinnedSessions.join('\0'), workspaceIds.join('\0')])

      const syncRef = React.useRef(null)
      syncRef.current = () => {
        if (typeof document === 'undefined') return
        injectStyle()
        const listArea = document.querySelector('[data-sidebar-list-area]')
        const workspaceSlot = document.querySelector('[data-slot="sidebar.workspaces"]')
        const mountParent = (workspaceSlot?.parentElement && workspaceSlot.parentElement !== document.body)
          ? workspaceSlot.parentElement
          : listArea
        let activeHost = hostElRef.current
        if (listArea && mountParent) {
          if (!activeHost) {
            activeHost = mountParent.querySelector('[data-runtime-pinned-host]') || document.querySelector('[data-runtime-pinned-host]')
            if (!activeHost) {
              activeHost = document.createElement('div')
              activeHost.dataset.runtimePinnedHost = ''
            }
            hostElRef.current = activeHost
          }
          if (workspaceSlot && mountParent === workspaceSlot.parentElement && typeof mountParent.insertBefore === 'function') {
            if (activeHost.parentNode !== mountParent || activeHost.nextElementSibling !== workspaceSlot) {
              mountParent.insertBefore(activeHost, workspaceSlot)
            }
          } else if (activeHost.parentNode !== listArea || listArea.firstElementChild !== activeHost) {
            listArea.prepend(activeHost)
          }
          if (hostEl !== activeHost) setHostEl(activeHost)
        }
        const nextView = readViewState()
        const nextViewKey = JSON.stringify([nextView.groupBy, nextView.orderBy, nextView.archivedFilter, nextView.sessionOrderByAccount])
        const nextWide = isListWide(listArea, activeHost)
        const nextSearching = isSearchActive()
        setEnv(prev => (
          prev.isWide === nextWide && prev.isSearching === nextSearching && prev.viewKey === nextViewKey
            ? prev
            : { isWide: nextWide, isSearching: nextSearching, viewState: nextView, viewKey: nextViewKey }
        ))

        if (listArea) {
          const pinnedProjectSet = new Set(effective.projects)
          for (const row of listArea.querySelectorAll('[data-row-key^="workspace:"]')) {
            if (activeHost && activeHost.contains(row)) continue
            const id = (row.getAttribute('data-row-key') || '').slice('workspace:'.length)
            if (!id || !workspaceById.has(id)) continue
            let button = row.querySelector('[data-runtime-pinned-project-button]')
            if (!button) {
              button = document.createElement('button')
              button.type = 'button'
              button.dataset.runtimePinnedProjectButton = ''
              button.addEventListener('click', (event) => {
                event.stopPropagation()
                const targetId = event.currentTarget?.dataset?.runtimePinnedWorkspaceId
                if (targetId) pinStore.toggleProject(targetId)
              })
              const actions = row.querySelector('[class*="rowActions"]') || row
              actions.prepend(button)
            }
            const isPinned = pinnedProjectSet.has(id)
            const pinnedFlag = isPinned ? 'true' : 'false'
            const label = isPinned ? t.unpinProject : t.pinProject
            if (button.dataset.runtimePinnedWorkspaceId !== id) button.dataset.runtimePinnedWorkspaceId = id
            if (button.dataset.pinned !== pinnedFlag) {
              button.dataset.pinned = pinnedFlag
              button.innerHTML = isPinned ? PIN_FILLED_SVG : PIN_OUTLINE_SVG
            }
            if (button.title !== label) button.title = label
            if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label)
          }
        }

        const panel = panelRef.current
        let canHide = Boolean(listArea && activeHost?.isConnected && panel?.isConnected && shouldShowPanel)
        if (canHide) {
          const listRect = typeof listArea.getBoundingClientRect === 'function' ? listArea.getBoundingClientRect() : null
          const panelRect = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : null
          if (listRect && listRect.width > 0 && (!panelRect || panelRect.width <= 0 || panelRect.height <= 0)) {
            canHide = false
          }
        }
        if (!canHide) {
          clearAllHidden()
          return
        }
        const renderedWorkspaces = new Set()
        const renderedSessions = new Set()
        const addRenderedKey = (entryKey) => {
          const [kind, id] = splitKey(entryKey)
          if (kind === 'workspace' && id) renderedWorkspaces.add(id)
          else if (kind === 'session' && id) renderedSessions.add(id)
        }
        if (panel.getAttribute('data-runtime-pinned-collapsed') === 'true') {
          const rawKeys = panel.getAttribute('data-runtime-pinned-keys') || ''
          for (const key of rawKeys.split('\0')) { if (key) addRenderedKey(key) }
        } else {
          for (const entry of panel.querySelectorAll('[data-runtime-pinned-entry]')) {
            addRenderedKey(entry.getAttribute('data-runtime-pinned-entry') || '')
          }
        }
        syncHideStyle(renderedSessions)
        for (const row of listArea.querySelectorAll('[data-row-key^="session:"]')) {
          if (activeHost.contains(row)) continue
          const id = (row.getAttribute('data-row-key') || '').slice('session:'.length)
          const holder = rowContainer(row, listArea)
          if (renderedSessions.has(id)) {
            if (holder.getAttribute('data-runtime-pinned-hidden') !== 'session') holder.setAttribute('data-runtime-pinned-hidden', 'session')
            if (holder !== row && row.getAttribute('data-runtime-pinned-hidden') === 'session') row.removeAttribute('data-runtime-pinned-hidden')
          } else {
            if (holder.getAttribute('data-runtime-pinned-hidden') === 'session') holder.removeAttribute('data-runtime-pinned-hidden')
            if (row.getAttribute('data-runtime-pinned-hidden') === 'session') row.removeAttribute('data-runtime-pinned-hidden')
          }
        }
        for (const row of listArea.querySelectorAll('[data-row-key^="workspace:"]')) {
          if (activeHost.contains(row)) continue
          const id = (row.getAttribute('data-row-key') || '').slice('workspace:'.length)
          const section = sectionForWorkspaceRow(row, listArea)
          if (!section) continue
          if (renderedWorkspaces.has(id)) {
            if (hasUnpinnedNestedChild(section, renderedWorkspaces)) {
              if (section.hasAttribute('data-runtime-pinned-hidden')) section.removeAttribute('data-runtime-pinned-hidden')
              for (const child of section.children || []) {
                if (child.getAttribute?.('role') === 'group') {
                  if (child.hasAttribute('data-runtime-pinned-hidden')) child.removeAttribute('data-runtime-pinned-hidden')
                } else if (child.getAttribute('data-runtime-pinned-hidden') !== 'member') {
                  child.setAttribute('data-runtime-pinned-hidden', 'member')
                }
              }
            } else {
              for (const child of section.children || []) {
                if (child.getAttribute?.('data-runtime-pinned-hidden') === 'member') child.removeAttribute('data-runtime-pinned-hidden')
              }
              if (section.getAttribute('data-runtime-pinned-hidden') !== 'section') section.setAttribute('data-runtime-pinned-hidden', 'section')
            }
          } else {
            if (section.hasAttribute('data-runtime-pinned-hidden')) section.removeAttribute('data-runtime-pinned-hidden')
            for (const child of section.children || []) {
              if (child.getAttribute?.('data-runtime-pinned-hidden') === 'member') child.removeAttribute('data-runtime-pinned-hidden')
            }
          }
        }
      }

      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined
        let disposed = false
        let syncing = false
        let rafId = null
        let timerId = null
        let observedTarget = null
        let observer = null

        const cancelScheduled = () => {
          if (rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
          if (timerId !== null) clearTimeout(timerId)
          rafId = null
          timerId = null
        }

        const ensureObserverTarget = () => {
          if (!observer || disposed) return
          const preferred = document.querySelector('[data-slot="sidebar.workspaces"]')
          const nextTarget = preferred || document.body
          if (!nextTarget || nextTarget === observedTarget) return
          observer.disconnect()
          observedTarget = nextTarget
          observer.observe(nextTarget, preferred
            ? { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-row-key'] }
            : { childList: true, subtree: true })
        }

        const runSync = () => {
          if (disposed || syncing) return
          syncing = true
          try {
            syncRef.current?.()
            ensureObserverTarget()
          } finally {
            observer?.takeRecords?.()
            syncing = false
          }
        }
        runSyncRef.current = runSync

        const scheduleSync = () => {
          if (disposed || syncing || rafId !== null || timerId !== null) return
          if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(() => { rafId = null; runSync() })
          } else {
            timerId = setTimeout(() => { timerId = null; runSync() }, 16)
          }
        }

        if (typeof MutationObserver === 'function') {
          observer = new MutationObserver((records) => {
            if (syncing) return
            const host = hostElRef.current
            if (host && Array.isArray(records) && records.length > 0 && records.every(r => host.contains(r.target))) return
            scheduleSync()
          })
        }

        const onInput = (event) => { if (event.target?.closest?.('[data-sidebar-workspace-header]')) scheduleSync() }
        const onClick = () => { if (document.querySelector('[data-sidebar-list-area]')) scheduleSync() }
        const onStorage = (event) => { if (!event.key || VIEW_STORAGE_KEY_RE.test(event.key)) scheduleSync() }
        document.addEventListener('input', onInput, true)
        document.addEventListener('click', onClick, false)
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('storage', onStorage)
        }
        runSync()
        return () => {
          disposed = true
          runSyncRef.current = null
          cancelScheduled()
          observer?.disconnect()
          document.removeEventListener('input', onInput, true)
          document.removeEventListener('click', onClick, false)
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('storage', onStorage)
          }
          clearAllHidden()
          for (const btn of document.querySelectorAll('[data-runtime-pinned-project-button]')) btn.remove()
          hostElRef.current?.remove?.()
          hostElRef.current = null
          for (const host of document.querySelectorAll('[data-runtime-pinned-host]')) host.remove()
        }
      }, [])

      React.useEffect(() => {
        if (runSyncRef.current) runSyncRef.current()
        else syncRef.current?.()
      }, [
        hostEl, shouldShowPanel, visibleEntries.join('\0'), effective.projects.join('\0'),
        pinnedSessions.join('\0'), workspaceIds.join('\0'), t.heading,
      ])

      if (!shouldShowPanel) return null
      return ReactDOM.createPortal(
        h(PinnedSection, {
          panelRef,
          entries: visibleEntries,
          pinnedState: effective,
          workspaceById,
          workspaceBySessionId,
          sessionById,
          pinnedSessions,
          archivedSessions,
          currentSessionId,
          statusMap,
          viewState: env.viewState,
          t,
          openSession,
          startSession,
          toggleSession,
          toggleProject: (id) => pinStore.toggleProject(id),
          toggleProjectExpanded: (id) => pinStore.toggleProjectExpanded(id),
          setProjectExpanded: (id, value) => pinStore.setProjectExpanded(id, value),
          moveEntry: (sourceKey, targetKey, half) => pinStore.moveEntry(sourceKey, targetKey, half, pinnedSessions, workspaceIds, workspaceReady),
          getTriggerProps,
        }),
        hostEl,
      )
    }

    function installWorkspaceDragRepair(ctx) {
      let sourceId = null
      let markedSection = null

      const clearMarker = () => {
        if (markedSection) {
          markedSection.removeAttribute('data-runtime-workspace-drop')
          markedSection = null
        }
      }
      const setMarker = (section, half) => {
        if (markedSection && markedSection !== section) markedSection.removeAttribute('data-runtime-workspace-drop')
        if (section && half) {
          section.setAttribute('data-runtime-workspace-drop', half)
          markedSection = section
        } else {
          markedSection = null
        }
      }
      const isVisibleSection = (section, header, listArea) => {
        if (!section || !header) return false
        const holder = rowContainer(header, listArea)
        if (section.hasAttribute('data-runtime-pinned-hidden')
          || header.hasAttribute('data-runtime-pinned-hidden')
          || holder.hasAttribute('data-runtime-pinned-hidden')) return false
        if (typeof section.closest === 'function' && section.closest('[data-runtime-pinned-hidden]')) return false
        return true
      }
      const findSectionById = (listArea, workspaceId) => {
        for (const row of listArea.querySelectorAll('[data-row-key^="workspace:"]')) {
          if (row.closest?.('[data-runtime-pinned-host]')) continue
          if (row.getAttribute('data-row-key') !== `workspace:${workspaceId}`) continue
          const section = sectionForWorkspaceRow(row, listArea)
          if (isVisibleSection(section, row, listArea)) return section
        }
        return null
      }
      const resolveDropCandidate = (event, listArea) => {
        let cursor = event.target instanceof Element ? event.target : event.target?.parentElement
        while (cursor && cursor !== listArea && cursor !== document.body) {
          const header = directWorkspaceHeader(cursor)
          if (header && isVisibleSection(cursor, header, listArea)) {
            const id = (header.getAttribute('data-row-key') || '').slice('workspace:'.length)
            if (id) {
              const rect = cursor.getBoundingClientRect()
              const half = rect.height > 0 && event.clientY >= rect.top + rect.height / 2 ? 'after' : 'before'
              return { section: cursor, targetId: id, half }
            }
          }
          cursor = cursor.parentElement
        }
        const candidates = []
        for (const row of listArea.querySelectorAll('[data-row-key^="workspace:"]')) {
          if (row.closest?.('[data-runtime-pinned-host]')) continue
          const id = (row.getAttribute('data-row-key') || '').slice('workspace:'.length)
          if (!id) continue
          const section = sectionForWorkspaceRow(row, listArea)
          if (!isVisibleSection(section, row, listArea)) continue
          const rect = section.getBoundingClientRect()
          if (rect.height <= 0) continue
          candidates.push({ section, targetId: id, rect })
        }
        if (candidates.length === 0) return null
        let best = null
        let bestDist = Infinity
        for (const item of candidates) {
          const dist = event.clientY < item.rect.top
            ? item.rect.top - event.clientY
            : (event.clientY > item.rect.bottom ? event.clientY - item.rect.bottom : 0)
          if (dist < bestDist) {
            bestDist = dist
            const half = event.clientY >= item.rect.top + item.rect.height / 2 ? 'after' : 'before'
            best = { section: item.section, targetId: item.targetId, half }
          }
        }
        return best
      }
      const computeDrop = (event, listArea) => {
        const candidate = resolveDropCandidate(event, listArea)
        if (!candidate) return null
        const items = ctx.workspaces?.list?.getSnapshot?.()?.items
        if (!Array.isArray(items) || items.length === 0) return null
        const view = readViewState()
        const nested = view.hasExplicitGroupBy
          ? view.groupBy === 'workspace-tree'
          : Boolean(listArea.querySelector('[role="group"]'))
        let plan = workspaceDropPlan(items, sourceId, candidate.targetId, candidate.half, { nested })
        if (!plan.valid) return { plan, section: null }
        let targetSection = candidate.section
        if (plan.targetId !== candidate.targetId) {
          const ancestorSection = findSectionById(listArea, plan.targetId)
          if (ancestorSection) {
            targetSection = ancestorSection
            const rect = ancestorSection.getBoundingClientRect()
            const adjustedHalf = rect.height > 0 && event.clientY >= rect.top + rect.height / 2 ? 'after' : 'before'
            plan = workspaceDropPlan(items, sourceId, plan.targetId, adjustedHalf, { nested })
          }
        }
        return { plan, section: targetSection }
      }

      const onStart = (event) => {
        const target = event.target instanceof Element ? event.target : null
        if (!target || target.closest('[data-runtime-pinned-host]')) { sourceId = null; return }
        const listArea = target.closest('[data-sidebar-list-area]')
        if (!listArea) { sourceId = null; return }
        const row = target.closest('[data-row-key^="workspace:"]')
        const id = row ? (row.getAttribute('data-row-key') || '').slice('workspace:'.length) : ''
        sourceId = id || null
        clearMarker()
      }
      const onDragOver = (event) => {
        if (!sourceId) return
        const target = event.target instanceof Element ? event.target : event.target?.parentElement
        const listArea = target?.closest?.('[data-sidebar-list-area]')
        if (!listArea) { clearMarker(); return }
        event.preventDefault()
        event.stopPropagation()
        if (target?.closest?.('[data-runtime-pinned-host]')) {
          clearMarker()
          try { event.dataTransfer.dropEffect = 'none' } catch {}
          return
        }
        const resolved = computeDrop(event, listArea)
        if (!resolved || !resolved.plan.valid || resolved.plan.noOp) {
          clearMarker()
          try { event.dataTransfer.dropEffect = 'none' } catch {}
          return
        }
        try { event.dataTransfer.dropEffect = 'move' } catch {}
        setMarker(resolved.section, resolved.plan.half)
      }
      const onDrop = (event) => {
        if (!sourceId) return
        const activeSource = sourceId
        const target = event.target instanceof Element ? event.target : event.target?.parentElement
        const listArea = target?.closest?.('[data-sidebar-list-area]')
        if (!listArea) { clearMarker(); sourceId = null; return }
        event.preventDefault()
        event.stopPropagation()
        if (!target?.closest?.('[data-runtime-pinned-host]')) {
          const resolved = computeDrop(event, listArea)
          if (resolved?.plan?.valid && !resolved.plan.noOp && typeof ctx.workspaces?.insertBefore === 'function') {
            Promise.resolve(ctx.workspaces.insertBefore(activeSource, resolved.plan.beforeWorkspaceId)).catch(() => {})
          }
        }
        clearMarker()
        sourceId = null
      }
      const onEnd = () => { clearMarker(); sourceId = null }

      document.addEventListener('dragstart', onStart, true)
      document.addEventListener('dragover', onDragOver, true)
      document.addEventListener('drop', onDrop, true)
      document.addEventListener('dragend', onEnd, true)
      return () => {
        clearMarker()
        sourceId = null
        document.removeEventListener('dragstart', onStart, true)
        document.removeEventListener('dragover', onDragOver, true)
        document.removeEventListener('drop', onDrop, true)
        document.removeEventListener('dragend', onEnd, true)
      }
    }

    function apply(ctx, config = {}) {
      if (config.enabled === false) return
      const pinStore = createPinStore()
      ctx.effect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
        const onStorage = (event) => {
          if (!event.key || event.key === PINNED_STORAGE_KEY) pinStore.syncFromStorage()
        }
        window.addEventListener('storage', onStorage)
        return () => window.removeEventListener('storage', onStorage)
      }, 'sidebar-pinned: storage sync')

      ctx.effect(() => installWorkspaceDragRepair(ctx), 'sidebar-pinned: workspace drag repair')

      const registerWorkspaceMenu = (targetCtx) => {
        const menus = targetCtx?.contextMenus || targetCtx?.get?.('contextMenus')
        if (!menus || typeof menus.register !== 'function') return
        targetCtx.effect(() => menus.register({
          id: 'runtime-tuning.workspace.pin',
          target: 'workspace',
          order: 50,
          observe: () => {
            const locale = getLocaleSource(targetCtx)
            return locale ? [pinStore, locale] : [pinStore]
          },
          resolve: ({ workspaceId }) => {
            if (!workspaceId) return []
            const pinned = pinStore.getSnapshot().projects.includes(workspaceId)
            const t = copyForLocale(getLocaleId(getLocaleSource(targetCtx)?.getSnapshot?.()))
            return [{
              id: 'pin',
              label: pinned ? t.unpinProject : t.pinProject,
              icon: { key: pinned ? 'workspace.unpin' : 'workspace.pin' },
              run: () => { pinStore.toggleProject(workspaceId) },
            }]
          },
        }), 'sidebar-pinned: workspace menu action')
      }
      if (typeof ctx.inject === 'function') ctx.inject(['contextMenus'], registerWorkspaceMenu)
      else registerWorkspaceMenu(ctx)

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'runtime-tuning.sidebar-pinned',
        order: -100,
        inject: () => ({
          pinStore,
          workspacesSource: ctx.workspaces?.list,
          sessionsSource: ctx.sessions?.list,
          statusSource: optionalService(ctx, 'uiSession.sessionStatus') ?? optionalService(ctx, 'uiSession')?.sessionStatus,
          localeSource: getLocaleSource(ctx),
          openSession: (sessionId) => ctx.uiWorkspace?.openSession?.(sessionId),
          startSession: (workspaceId) => ctx.uiWorkspace?.startSession?.(workspaceId),
          toggleSession: (sessionId) => {
            const snap = ctx.workspaces?.list?.getSnapshot?.()
            const pinned = Array.isArray(snap?.pinnedSessionIds) && snap.pinnedSessionIds.includes(sessionId)
            const target = ctx.uiWorkspace?.[pinned ? 'unpinSession' : 'pinSession'] ? ctx.uiWorkspace : ctx.workspaces
            const fn = target?.[pinned ? 'unpinSession' : 'pinSession']
            return typeof fn === 'function' ? fn.call(target, sessionId) : undefined
          },
        }),
      }, PinnedPortalHost))
    }

    exports.apply = apply
    exports.inject = ['slots', 'workspaces', 'sessions', 'uiWorkspace']
    exports.__internal = {
      findWorkspaceViewKey,
      normalizePinnedState,
      reconcilePinnedOrder,
      toggleProjectState,
      toggleProjectExpandedState,
      reorderPinnedEntries,
      projectVisibleSessions,
      normalizePathInfo,
      owningParentFolder,
      workspaceDropPlan,
    }
    return exports
  },
})
