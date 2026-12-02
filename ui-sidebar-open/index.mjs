import { optionalSchema, tryHostImport } from '../plugins/host-modules.mjs?v=0.2.28'
import { createRecorder } from '../plugins/log.mjs'
import {
  SIDEBAR_OPEN_PROMPT,
  SIDEBAR_OPEN_TOOL,
  createSidebarOpenToolDefinition,
} from '../plugins/sidebar-open.mjs'

const preloadedTools = await tryHostImport('dsh-tools')
const preloadedFs = await tryHostImport('dsh-fs')
const record = createRecorder('sidebar-open.log')

export const name = 'dsh-runtime-tuning-sidebar-open'
export const inject = ['tools', 'fs', 'systemPrompt', 'workingDirectory']
export const Config = await optionalSchema((z) => z.object({
  enabled: z.boolean()
    .default(true)
    .description(
      '启用模型自主右侧栏预览工具（open_sidebar）。 / ' +
      'Enable the open_sidebar tool so the agent can open files or HTTP(S) URLs in the right sidebar.',
    ),
}))

const DEFAULTS = { enabled: true }

function registerSidebarOpen(ctx, toolsMod, fsMod) {
  if (!toolsMod?.defineTool || !fsMod) {
    record({ event: 'host-unavailable', missing: [!toolsMod?.defineTool && 'dsh-tools', !fsMod && 'dsh-fs'].filter(Boolean) })
    return
  }
  try {
    ctx.tools.register(createSidebarOpenToolDefinition({
      fs: ctx.fs,
      workingDirectory: ctx.workingDirectory,
      defineTool: toolsMod.defineTool,
      ToolArgsError: toolsMod.ToolArgsError,
      FsError: fsMod.FsError,
    }))
    ctx.systemPrompt.section({
      name: 'dsh-runtime-tuning-sidebar-open',
      order: ctx.systemPrompt.getSectionOrder('DELIVERABLE_FILE_REFERENCES') + 1,
      text: ({ scope, agent } = {}) => {
        if (ctx.tools.get(SIDEBAR_OPEN_TOOL, scope) === undefined) return ''
        if ((agent?.session?.header?.delegationDepth ?? 0) > 0) return ''
        return SIDEBAR_OPEN_PROMPT
      },
    })
    record({ event: 'loaded' })
  } catch (error) {
    record({ event: 'register-failed', error: String(error).slice(0, 300) })
  }
}

/** Register the `open_sidebar` tool and concise guidance for user-facing agents. */
export function apply(ctx, config = {}) {
  const c = { ...DEFAULTS, ...config }
  if (!c.enabled) return
  if (preloadedTools?.defineTool && preloadedFs) {
    registerSidebarOpen(ctx, preloadedTools, preloadedFs)
    return
  }
  void Promise.all([
    preloadedTools ? Promise.resolve(preloadedTools) : tryHostImport('dsh-tools', ctx),
    preloadedFs ? Promise.resolve(preloadedFs) : tryHostImport('dsh-fs', ctx),
  ]).then(([toolsMod, fsMod]) => {
    registerSidebarOpen(ctx, toolsMod, fsMod)
  }).catch((error) => {
    record({ event: 'register-failed', error: String(error).slice(0, 300) })
  })
}
