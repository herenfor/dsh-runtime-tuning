window.__ModuleLoader__.load({
  id: '@herenfor/dsh-tune-sidebar-pinned',
  factory: (require) => {
    const exports = {}
    const React = require('react')
    const h = React.createElement
    const PINNED_STORAGE_KEY = 'dsh.tune.sidebar-pinned.v1'

    const emptyState = () => ({ projects: [], order: [] })
    const splitKey = (key) => {
      const separator = key.indexOf(':')
      return separator < 0 ? ['', key] : [key.slice(0, separator), key.slice(separator + 1)]
    }
    const readState = () => {
      try {
        const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(PINNED_STORAGE_KEY)
        const value = raw ? JSON.parse(raw) : null
        if (!value || typeof value !== 'object' || Array.isArray(value)) return emptyState()
        return {
          projects: [...new Set(Array.isArray(value.projects) ? value.projects.filter(v => typeof v === 'string' && v) : [])],
          order: [...new Set(Array.isArray(value.order) ? value.order.filter(v => typeof v === 'string' && v) : [])],
        }
      } catch { return emptyState() }
    }
    const saveState = (state) => {
      try { localStorage?.setItem(PINNED_STORAGE_KEY, JSON.stringify(state)) } catch {}
    }
    const pathSlash = (path) => String(path).replaceAll('\\', '/').replace(/\/+$/, '')
    const pathNamespace = (path) => {
      const value = pathSlash(path)
      if (/^[A-Za-z]:\//.test(value)) return `drive:${value[0].toLowerCase()}`
      if (value.startsWith('//')) return 'unc'
      return 'posix'
    }
    const owningParent = (path, parents) => {
      const child = pathSlash(path)
      const namespace = pathNamespace(child)
      let owner, length = -1
      for (const parent of parents) {
        if (pathNamespace(parent) !== namespace) continue
        const root = pathSlash(parent)
        const left = namespace === 'posix' ? child : child.toLowerCase()
        const right = namespace === 'posix' ? root : root.toLowerCase()
        if (left !== right && left.startsWith(`${right}/`) && root.length > length) {
          owner = parent; length = root.length
        }
      }
      return owner
    }
    const dropAnchor = (items, sourceId, targetId, half) => {
      const source = items.find(item => item.workspaceId === sourceId)
      const target = items.find(item => item.workspaceId === targetId)
      if (!source || !target || sourceId === targetId) return undefined
      const paths = items.map(item => item.path)
      const owner = owningParent(source.path, paths)
      if (owner !== owningParent(target.path, paths)) return undefined
      const siblings = items.filter(item => owningParent(item.path, paths) === owner)
      const targetIndex = siblings.findIndex(item => item.workspaceId === targetId)
      return siblings[targetIndex + (half === 'after' ? 1 : 0)]?.workspaceId
    }
    const writeOrder = (state, ids, workspaceIds) => {
      const valid = new Set([...workspaceIds.map(id => `workspace:${id}`), ...ids.map(id => `session:${id}`)])
      const order = state.order.filter(key => valid.has(key))
      const seen = new Set(order)
      for (const id of state.projects) {
        const key = `workspace:${id}`
        if (valid.has(key) && !seen.has(key)) { order.push(key); seen.add(key) }
      }
      for (const id of ids) {
        const key = `session:${id}`
        if (!seen.has(key)) { order.push(key); seen.add(key) }
      }
      return { projects: state.projects.filter(id => workspaceIds.includes(id)), order }
    }

    const injectStyle = () => {
      if (typeof document === 'undefined' || document.querySelector('[data-runtime-tuning-pinned-css]')) return
      const style = document.createElement('style')
      style.dataset.runtimeTuningPinnedCss = ''
      style.textContent = [
        '[data-runtime-pinned-panel]{position:absolute;z-index:2;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;padding:6px 8px 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-specific-sidebar-fill);border-bottom:1px solid var(--dsw-alias-border-l3);overflow:hidden}',
        '[data-runtime-pinned-item]{display:flex;align-items:center;min-width:0;gap:6px;padding:4px 6px;border-radius:var(--dsw-radius-sm);color:inherit;font:inherit;text-align:left;background:transparent;border:0;cursor:pointer}',
        '[data-runtime-pinned-item]:hover{background:var(--dsw-alias-fill-tsp-white-l2)}',
        '[data-runtime-pinned-label]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '[data-runtime-pinned-child]{padding-left:24px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
        '[data-runtime-pinned-unpin]{margin-left:auto;opacity:.65;border:0;background:transparent;color:inherit;cursor:pointer}',
        '[data-runtime-pinned-hidden]{display:none!important}',
        '[data-runtime-pinned-project-button]{margin-left:auto;opacity:.65;border:0;background:transparent;color:inherit;cursor:pointer}',
      ].join('')
      document.head.appendChild(style)
    }

    function PinnedPanel({ useWorkspaces, useSessions, openSession, toggleSession }) {
      const workspaces = (typeof useWorkspaces === 'function' ? useWorkspaces(snapshot => snapshot) : null) || { items: [], pinnedSessionIds: [] }
      const sessions = (typeof useSessions === 'function' ? useSessions(snapshot => snapshot) : null) || { byId: {} }
      const [state, setState] = React.useState(readState)
      const stateRef = React.useRef(state)
      const panelRef = React.useRef(null)
      stateRef.current = state
      const pinnedSessions = Array.isArray(workspaces.pinnedSessionIds) ? workspaces.pinnedSessionIds : []
      const workspaceItems = Array.isArray(workspaces.items) ? workspaces.items : []
      const workspaceIds = workspaceItems.map(item => item.workspaceId)
      const nextState = writeOrder(state, pinnedSessions, workspaceIds)
      const entries = nextState.order.filter(key => {
        const [kind, id] = splitKey(key)
        return (kind === 'workspace' && nextState.projects.includes(id))
          || (kind === 'session' && pinnedSessions.includes(id))
      })
      const workspaceById = new Map(workspaceItems.map(item => [item.workspaceId, item]))
      const sessionById = sessions && sessions.byId && typeof sessions.byId === 'object' ? sessions.byId : {}
      const pinnedProjects = nextState.projects.map(id => workspaceById.get(id)).filter(Boolean)
      const hasPinnedEntries = pinnedProjects.length > 0 || pinnedSessions.length > 0
      const projectKey = nextState.projects.join('\0')
      const orderKey = nextState.order.join('\0')
      const sessionKey = pinnedSessions.join('\0')

      const persist = (updated) => { stateRef.current = updated; setState(updated); saveState(updated) }
      React.useEffect(() => {
        if (nextState.projects.length !== state.projects.length || nextState.order.length !== state.order.length) {
          stateRef.current = nextState
          setState(nextState)
          saveState(nextState)
        }
      }, [nextState.projects.length, nextState.order.length, state.projects.length, state.order.length])
      const toggleProject = (workspaceId) => {
        const projects = nextState.projects.includes(workspaceId)
          ? nextState.projects.filter(id => id !== workspaceId)
          : [...nextState.projects, workspaceId]
        const key = `workspace:${workspaceId}`
        const order = projects.includes(workspaceId)
          ? [...nextState.order.filter(value => value !== key), key]
          : nextState.order.filter(value => value !== key)
        persist({ projects, order })
      }
      const moveEntry = (source, target) => {
        if (!source || !target || source === target) return
        const order = nextState.order.filter(key => key !== source)
        const index = order.indexOf(target)
        order.splice(index < 0 ? order.length : index, 0, source)
        persist({ projects: nextState.projects, order })
      }

      React.useEffect(() => {
        injectStyle()
        const sync = () => {
          const pinned = new Set(workspaces.pinnedSessionIds)
          for (const row of document.querySelectorAll('[data-row-key^="session:"]')) {
            const id = row.getAttribute('data-row-key').slice('session:'.length)
            row.toggleAttribute('data-runtime-pinned-hidden', pinned.has(id))
          }
          for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
            const id = row.getAttribute('data-row-key').slice('workspace:'.length)
            if (!workspaceById.has(id)) continue
            let button = row.querySelector('[data-runtime-pinned-project-button]')
            if (!button) {
              button = document.createElement('button')
              button.type = 'button'
              button.dataset.runtimePinnedProjectButton = ''
              button.addEventListener('click', event => { event.stopPropagation(); toggleProject(id) })
              row.querySelector('[class*="rowActions"]')?.append(button)
            }
            const icon = nextState.projects.includes(id) ? '📌' : '📍'
            const label = nextState.projects.includes(id) ? '取消置顶项目' : '置顶项目'
            if (button.textContent !== icon) button.textContent = icon
            if (button.title !== label) button.title = label
            if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label)
          }
          for (const button of document.querySelectorAll('[data-runtime-pinned-project-button]')) {
            if (!button.closest('[data-row-key^="workspace:"]')) button.remove()
          }
          const anchor = document.querySelector('[data-slot="sidebar.workspaces"]')
          const browser = anchor?.firstElementChild
          const panel = panelRef.current
          const panelHeight = panel?.getBoundingClientRect?.().height ?? 0
          if (browser) browser.style.paddingTop = panelHeight > 0 && panel?.textContent?.trim() ? `${panelHeight}px` : ''
          if (panel && anchor) {
            const frame = document.querySelector('[data-shell-overlay]')
            const area = anchor.getBoundingClientRect()
            const base = frame?.getBoundingClientRect()
            panel.style.left = `${area.left - (base?.left ?? 0)}px`
            panel.style.top = `${area.top - (base?.top ?? 0)}px`
            panel.style.width = `${area.width}px`
          }
        }
        let scheduled = false
        const observer = new MutationObserver(() => {
          if (scheduled) return
          scheduled = true
          queueMicrotask(() => { scheduled = false; sync() })
        })
        const observeRoot = document.querySelector('[data-slot="sidebar.workspaces"]') || document.body
        observer.observe(observeRoot, { childList: true, subtree: true })
        const resize = new ResizeObserver(sync)
        if (panelRef.current) resize.observe(panelRef.current)
        sync()
        return () => {
          observer.disconnect(); resize.disconnect()
          for (const row of document.querySelectorAll('[data-runtime-pinned-hidden]')) row.removeAttribute('data-runtime-pinned-hidden')
          const browser = document.querySelector('[data-slot="sidebar.workspaces"]')?.firstElementChild
          if (browser) browser.style.paddingTop = ''
        }
      }, [workspaces.items, sessionKey, projectKey, orderKey, entries.length])

      const onDragStart = (event, key) => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', key)
      }
      const onDrop = (event, key) => {
        event.preventDefault()
        moveEntry(event.dataTransfer.getData('text/plain'), key)
      }
      const itemFor = (key) => {
        const [kind, id] = splitKey(key)
        if (kind === 'workspace') return workspaceById.get(id)
        return sessionById[id]
      }
      if (!hasPinnedEntries) return null
      return h('div', { ref: panelRef, 'data-runtime-pinned-panel': '' },
        entries.map(key => {
          const [kind, id] = splitKey(key)
          const item = itemFor(key)
          const title = kind === 'workspace'
            ? (item?.title || id)
            : (item?.displayTitle || item?.title || id)
          const children = kind === 'workspace'
            ? (item?.sessionIds || []).filter(sessionId => !pinnedSessions.includes(sessionId)).map(sessionId => {
              const session = sessionById[sessionId]
              if (!session) return null
              return h('button', {
                key: `session:${sessionId}`, type: 'button', draggable: true,
                'data-runtime-pinned-item': '', 'data-runtime-pinned-child': '',
                onClick: () => openSession(sessionId),
                onDragStart: event => { event.stopPropagation(); onDragStart(event, `session:${sessionId}`) },
                onDragOver: event => { event.preventDefault() },
                onDrop: event => { event.stopPropagation(); onDrop(event, `session:${sessionId}`) },
              }, h('span', { 'data-runtime-pinned-label': '' }, session.displayTitle || session.title || sessionId))
            }) : []
          return h('div', { key, draggable: true, 'data-runtime-pinned-item': '',
            onDragStart: event => onDragStart(event, key),
            onDragOver: event => { event.preventDefault() },
            onDrop: event => onDrop(event, key) },
          h('span', { 'data-runtime-pinned-label': '', onClick: () => {
            if (kind === 'session') openSession(id)
            else [...document.querySelectorAll('[data-row-key^="workspace:"]')]
              .find(row => row.getAttribute('data-row-key') === `workspace:${id}`)?.click()
          } }, title),
          h('button', { type: 'button', 'data-runtime-pinned-unpin': '',
            'aria-label': kind === 'workspace' ? '取消置顶项目' : '取消置顶会话',
            onClick: event => { event.stopPropagation(); kind === 'workspace' ? toggleProject(id) : toggleSession(id) },
          }, '×'), children)
        }))
    }

    function installWorkspaceDragRepair(ctx) {
      let sourceId
      const findWorkspace = (node) => node instanceof Element ? node.closest('[data-row-key^="workspace:"]') : null
      const onStart = event => {
        const row = findWorkspace(event.target)
        sourceId = row?.getAttribute('data-row-key')?.slice('workspace:'.length)
      }
      const onEnd = () => { sourceId = undefined }
      const onDrop = event => {
        if (!sourceId) return
        const row = findWorkspace(event.target)
        const targetId = row?.getAttribute('data-row-key')?.slice('workspace:'.length)
        if (!targetId || targetId === sourceId) return
        const rect = row.getBoundingClientRect()
        const half = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
        const items = ctx.workspaces.list.getSnapshot().items
        const source = items.find(item => item.workspaceId === sourceId)
        const target = items.find(item => item.workspaceId === targetId)
        const paths = items.map(item => item.path)
        if (!source || !target || owningParent(source.path, paths) !== owningParent(target.path, paths)) return
        const anchor = dropAnchor(items, sourceId, targetId, half)
        event.preventDefault(); event.stopPropagation()
        void ctx.workspaces.insertBefore(sourceId, anchor)
      }
      document.addEventListener('dragstart', onStart, true)
      document.addEventListener('dragend', onEnd, true)
      document.addEventListener('drop', onDrop, true)
      return () => {
        document.removeEventListener('dragstart', onStart, true)
        document.removeEventListener('dragend', onEnd, true)
        document.removeEventListener('drop', onDrop, true)
      }
    }

    function apply(ctx, config = {}) {
      if (config.enabled === false) return
      ctx.effect(() => installWorkspaceDragRepair(ctx), 'sidebar-pinned: workspace drag repair')
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'runtime-tuning.sidebar-pinned', order: -100,
        inject: () => ({
          hooks: {
            workspaces: ctx.workspaces.list,
            sessions: ctx.sessions.list,
          },
          openSession: sessionId => ctx.uiWorkspace.openSession(sessionId),
          toggleSession: sessionId => {
            const pinned = ctx.workspaces.list.getSnapshot().pinnedSessionIds.includes(sessionId)
            return pinned ? ctx.workspaces.unpinSession(sessionId) : ctx.workspaces.pinSession(sessionId)
          },
        }),
      }, PinnedPanel))
    }
    exports.apply = apply
    exports.inject = ['slots', 'workspaces', 'sessions', 'uiWorkspace']
    return exports
  },
})
