export const PINNED_STORAGE_KEY = 'dsh.tune.sidebar-pinned.v1'

export function emptyPinnedState() {
  return { projects: [], order: [] }
}

export function normalizePinnedState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyPinnedState()
  const projects = Array.isArray(raw.projects)
    ? [...new Set(raw.projects.filter(value => typeof value === 'string' && value.length > 0))]
    : []
  const order = Array.isArray(raw.order)
    ? [...new Set(raw.order.filter(value => typeof value === 'string' && value.length > 0))]
    : []
  return { projects, order }
}

export function reconcilePinnedOrder(state, sessionIds, workspaceIds) {
  const valid = new Set([...workspaceIds.map(id => `workspace:${id}`), ...sessionIds.map(id => `session:${id}`)])
  const order = state.order.filter(key => valid.has(key))
  const known = new Set(order)
  for (const id of state.projects) {
    const key = `workspace:${id}`
    if (valid.has(key) && !known.has(key)) { order.push(key); known.add(key) }
  }
  for (const id of sessionIds) {
    const key = `session:${id}`
    if (!known.has(key)) { order.push(key); known.add(key) }
  }
  return { projects: state.projects.filter(id => workspaceIds.includes(id)), order }
}

export function toggleProject(state, workspaceId) {
  const projects = state.projects.includes(workspaceId)
    ? state.projects.filter(id => id !== workspaceId)
    : [...state.projects, workspaceId]
  const key = `workspace:${workspaceId}`
  const order = projects.includes(workspaceId)
    ? [...state.order.filter(value => value !== key), key]
    : state.order.filter(value => value !== key)
  return { projects, order }
}

function slashPath(path) {
  return String(path).replaceAll('\\', '/').replace(/\/+$/, '')
}

export function pathNamespace(path) {
  const value = slashPath(path)
  if (/^[A-Za-z]:\//.test(value)) return `drive:${value[0].toLowerCase()}`
  if (value.startsWith('//')) return 'unc'
  return 'posix'
}

export function owningParentFolder(path, parents) {
  const child = slashPath(path)
  const namespace = pathNamespace(child)
  let owner
  let length = -1
  for (const parent of parents) {
    if (pathNamespace(parent) !== namespace) continue
    const root = slashPath(parent)
    const comparableChild = namespace === 'posix' ? child : child.toLowerCase()
    const comparableRoot = namespace === 'posix' ? root : root.toLowerCase()
    if (comparableChild !== comparableRoot && comparableChild.startsWith(`${comparableRoot}/`) && root.length > length) {
      owner = parent
      length = root.length
    }
  }
  return owner
}

export function workspaceDropAnchor(workspaces, sourceId, targetId, half = 'before') {
  const source = workspaces.find(item => item.workspaceId === sourceId)
  const target = workspaces.find(item => item.workspaceId === targetId)
  if (!source || !target || sourceId === targetId) return undefined
  const paths = workspaces.map(item => item.path)
  const owner = owningParentFolder(source.path, paths)
  if (owner !== owningParentFolder(target.path, paths)) return undefined
  const siblings = workspaces.filter(item => owningParentFolder(item.path, paths) === owner)
  const targetIndex = siblings.findIndex(item => item.workspaceId === targetId)
  const anchorIndex = half === 'after' ? targetIndex + 1 : targetIndex
  return siblings[anchorIndex]?.workspaceId
}
