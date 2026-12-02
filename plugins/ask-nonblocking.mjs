// ask-nonblocking：让 ask_user_question 问完不干等。
// DSH 自带的 dsh-tool-ask-user 有 mode: timed（超时后返回 pending，模型继续做别的；用户之后的回答
// 作为 user-question-reply 插进来），但它嵌在每个 agent preset 的 config.plugins 里，profile 补丁够不到。
// 这里在每个顶层 agent 自己的作用域里，用宿主里同一份官方模块注册 timed 版本；作用域内的注册会遮蔽 preset 里的阻塞版。
// 任何一步失败都只记日志，agent 保持原来的阻塞版。
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hostAnchors, hostImport, optionalSchema } from './host-modules.mjs?v=0.2.27'
import { createRecorder } from './log.mjs'

export const name = 'dsh-runtime-tuning-ask-nonblocking'

const DEFAULTS = { enabled: true, timeout: 1 }
export const Config = await optionalSchema((z) => z.object({
  enabled: z.boolean().default(true).description('将顶层会话的 ask_user_question 切换为非阻塞 timed 模式。 / Switch top-level ask_user_question to non-blocking timed mode.'),
  timeout: z.number().min(0).default(1).description('提问返回 pending 前的等待秒数。 / Seconds to wait before returning pending to the agent.'),
}))
const record = createRecorder('ask-nonblocking.log')
const PACKAGE_DIR = '@deepseek-ai+dsh-tool-ask-user@'

/** 找官方 dsh-tool-ask-user 的入口，要和 preset 加载的是同一份。 */
export async function findOfficialAskUser(entryScript, read = readdir, resolve = realpath) {
  const entries = Array.isArray(entryScript) ? entryScript.filter(Boolean) : [entryScript]
  let lastError
  for (const entry of entries) {
    try {
      const bin = await resolve(entry)
      // 先找正在运行的 dsh 旁边链接的那一份：升级以后 store 里会同时留着新旧两个版本。
      const scope = '/node_modules/@deepseek-ai/'
      const own = bin.lastIndexOf(scope)
      if (own >= 0) {
        try { return join(await resolve(bin.slice(0, own + scope.length) + 'dsh-tool-ask-user'), 'lib/index.js') } catch {}
      }
      const at = bin.indexOf('/.pnpm/')
      if (at < 0) throw new Error('host is not a pnpm install; cannot locate dsh-tool-ask-user')
      const store = bin.slice(0, at + '/.pnpm'.length)
      const dirs = (await read(store)).filter((n) => n.startsWith(PACKAGE_DIR))
      if (dirs.length !== 1) throw new Error(`expected one dsh-tool-ask-user in the host store, found ${dirs.length}`)
      return join(store, dirs[0], 'node_modules/@deepseek-ai/dsh-tool-ask-user/lib/index.js')
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('host is not a pnpm install; cannot locate dsh-tool-ask-user')
}

/** 只处理顶层 agent：子代理不直接面对用户。 */
export function isTopLevelAgent(agent) {
  return (agent?.session?.header?.delegationDepth ?? 0) === 0 && agent?.ctx !== undefined
}

export function apply(ctx, config = {}) {
  const c = { ...DEFAULTS, ...config }
  if (!c.enabled) return
  record({ event: 'loaded', config: c })
  let official
  const load = () => (official ??= (async () => {
    try {
      return await hostImport('dsh-tool-ask-user', ctx)
    } catch {
      return import(pathToFileURL(await findOfficialAskUser(hostAnchors(ctx))).href)
    }
  })())
  ctx.on('agent/created', async ({ agent }) => {
    if (!isTopLevelAgent(agent)) return
    try {
      agent.ctx.plugin(await load(), { mode: 'timed', timeout: c.timeout })
      record({ event: 'shadowed', session: agent.id, timeout: c.timeout })
    } catch (error) {
      official = undefined
      record({ event: 'failed', session: agent.id, error: String(error).slice(0, 300) })
    }
  })
}
