export const PINNED_STORAGE_KEY = 'dsh.tune.sidebar-pinned.v1'
export const DEFAULT_WORKSPACE_DIRECTORY = 'default-workspace'
export const VIEW_STORAGE_KEY_PREFIX = 'dsh.workspace.view.v'
export const DEFAULT_VIEW_STORAGE_KEY = 'dsh.workspace.view.v5'

/** Pick the highest-versioned `dsh.workspace.view.v<N>` key present in storage (falls back to v5). */
export function findWorkspaceViewKey(storage) {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return DEFAULT_VIEW_STORAGE_KEY
  }
  let bestKey = DEFAULT_VIEW_STORAGE_KEY
  let bestVersion = -1
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i)
    const match = typeof k === 'string' ? /^dsh\.workspace\.view\.v(\d+)$/.exec(k) : null
    if (!match) continue
    const ver = Number(match[1])
    if (Number.isFinite(ver) && ver > bestVersion) {
      bestVersion = ver
      bestKey = k
    }
  }
  return bestKey
}

export function emptyPinnedState() {
  return { projects: [], order: [], expanded: {} }
}

export function normalizePinnedState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyPinnedState()
  const projects = Array.isArray(raw.projects)
    ? [...new Set(raw.projects.filter(value => typeof value === 'string' && value.length > 0))]
    : []
  const order = Array.isArray(raw.order)
    ? [...new Set(raw.order.filter(value => typeof value === 'string' && value.length > 0))]
    : []
  const expanded = {}
  if (raw.expanded && typeof raw.expanded === 'object' && !Array.isArray(raw.expanded)) {
    for (const [key, value] of Object.entries(raw.expanded)) {
      if (typeof key === 'string' && key.length > 0 && typeof value === 'boolean') {
        expanded[key] = value
      }
    }
  }
  return { projects, order, expanded }
}

export function reconcilePinnedOrder(state, sessionIds, workspaceIds, options = {}) {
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

export function toggleProject(state, workspaceId) {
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

export function toggleProjectExpanded(state, workspaceId) {
  const normalized = normalizePinnedState(state)
  if (typeof workspaceId !== 'string' || workspaceId.length === 0) return normalized
  const current = normalized.expanded[workspaceId] !== false
  return {
    ...normalized,
    expanded: { ...normalized.expanded, [workspaceId]: !current },
  }
}

export function reorderPinnedEntries(order, sourceKey, targetKey, half = 'before') {
  if (!Array.isArray(order) || !sourceKey || !targetKey || sourceKey === targetKey) {
    return Array.isArray(order) ? [...order] : []
  }
  const sourceIndex = order.indexOf(sourceKey)
  const targetIndex = order.indexOf(targetKey)
  if (sourceIndex < 0 || targetIndex < 0) return [...order]
  const next = order.filter(key => key !== sourceKey)
  const nextTargetIndex = next.indexOf(targetKey)
  const insertIndex = nextTargetIndex + (half === 'after' ? 1 : 0)
  next.splice(insertIndex, 0, sourceKey)
  return next
}

export function projectVisibleSessions(workspace, sessionById, options = {}) {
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
    if (!summary) continue
    if (summary.origin === 'subagent') continue
    if (summary.blank && summary.id !== currentSessionId) continue
    visible.push(summary)
    visibleMap.set(id, summary)
  }

  const byRecency = (list) => [...list].sort((a, b) => {
    const delta = (b.updatedAt || 0) - (a.updatedAt || 0)
    if (delta !== 0) return delta
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)
  })

  let ordered
  if (orderBy === 'manual' && manualOrder.length > 0) {
    const seen = new Set()
    const saved = []
    for (const id of manualOrder) {
      const summary = visibleMap.get(id)
      if (!summary || seen.has(id)) continue
      seen.add(id)
      saved.push(summary)
    }
    const rest = byRecency(visible.filter(summary => !seen.has(summary.id)))
    ordered = [...saved, ...rest]
  } else {
    ordered = byRecency(visible)
  }

  const currentBlank = currentSessionId && visibleMap.get(currentSessionId)?.blank === true
    ? visibleMap.get(currentSessionId)
    : null
  if (currentBlank) {
    return [currentBlank, ...ordered.filter(summary => summary.id !== currentBlank.id)]
  }
  return ordered
}

function slashPath(path) {
  const value = String(path ?? '')
  const windowsLike = /^[A-Za-z]:[/\\]?/.test(value) || value.startsWith('\\\\') || value.startsWith('//')
  const slashed = windowsLike ? value.replaceAll('\\', '/') : value
  if (slashed === '/') return '/'
  return slashed.replace(/\/+$/, '')
}

export function normalizePathInfo(path) {
  const raw = slashPath(path)
  if (/^[A-Za-z]:(?:\/|$)/.test(raw)) {
    const drive = raw[0].toLowerCase()
    return { namespace: `drive:${drive}`, comparable: raw.toLowerCase() }
  }
  const wslMatch = /^\/\/(?:wsl\.localhost|wsl\$)\/([^/]+)(?:\/(.*))?$/i.exec(raw)
  if (wslMatch) {
    const distro = wslMatch[1].toLowerCase()
    const rest = wslMatch[2] ? `/${wslMatch[2]}` : ''
    return { namespace: `wsl:${distro}`, comparable: `//wsl/${distro}${rest}` }
  }
  const uncMatch = /^\/\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(raw)
  if (uncMatch) {
    const server = uncMatch[1].toLowerCase()
    const share = uncMatch[2].toLowerCase()
    const rest = uncMatch[3] ? `/${uncMatch[3].toLowerCase()}` : ''
    return { namespace: `unc:${server}/${share}`, comparable: `//${server}/${share}${rest}` }
  }
  const mntMatch = /^\/mnt\/([A-Za-z])(?:\/(.*))?$/.exec(raw)
  if (mntMatch) {
    const drive = mntMatch[1].toLowerCase()
    const rest = mntMatch[2] ? `/${mntMatch[2].toLowerCase()}` : ''
    return { namespace: `mnt:${drive}`, comparable: `/mnt/${drive}${rest}` }
  }
  return { namespace: 'posix', comparable: raw }
}

export function pathNamespace(path) {
  return normalizePathInfo(path).namespace
}

export function owningParentFolder(path, parents) {
  const child = normalizePathInfo(path)
  let owner
  let length = -1
  for (const parent of parents) {
    const root = normalizePathInfo(parent)
    if (root.namespace !== child.namespace) continue
    if (child.comparable === root.comparable) continue
    const prefix = root.comparable === '/' ? '/' : `${root.comparable}/`
    if (child.comparable.startsWith(prefix) && root.comparable.length > length) {
      owner = parent
      length = root.comparable.length
    }
  }
  return owner
}

function buildOwnerMap(workspaces, nested) {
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

function isDescendantOf(workspaceId, ancestorId, ownerOf) {
  let cursor = ownerOf.get(workspaceId)
  const seen = new Set()
  while (cursor !== undefined && !seen.has(cursor)) {
    if (cursor === ancestorId) return true
    seen.add(cursor)
    cursor = ownerOf.get(cursor)
  }
  return false
}

export function workspaceDropPlan(workspaces, sourceId, targetId, half = 'before', options = {}) {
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
      if (candidateId === sourceId) continue
      if (isDescendantOf(candidateId, effectiveTargetId, ownerOf)) continue
      beforeWorkspaceId = candidateId
      break
    }
  }

  return {
    valid: true,
    noOp: false,
    targetId: effectiveTargetId,
    half,
    beforeWorkspaceId,
  }
}

export function workspaceDropAnchor(workspaces, sourceId, targetId, half = 'before', options = { nested: true }) {
  const plan = workspaceDropPlan(workspaces, sourceId, targetId, half, options)
  if (!plan.valid || plan.noOp) return undefined
  return plan.beforeWorkspaceId
}
