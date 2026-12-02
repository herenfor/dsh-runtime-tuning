// 子插件共用的诊断日志：每个子插件一个 JSON lines 文件，放在 $DSH_HOME/logs/dsh-runtime-tuning/。
// 只记录事实（事件、规则、秒数、会话 id、状态），不记录命令全文或对话内容。
// 支持按体积单份轮转（超出 maxBytes 时滚动为 <file>.1），避免长期运行无限增长。
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024

export function logDir() {
  const home = process.env.DSH_HOME && process.env.DSH_HOME.trim().length > 0
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'logs', 'dsh-runtime-tuning')
}

function resolveMaxBytes(explicit) {
  if (typeof explicit === 'number' && Number.isFinite(explicit)) return explicit
  const envRaw = process.env.DSH_TUNE_LOG_MAX_BYTES
  if (envRaw !== undefined && envRaw !== '') {
    const parsed = Number(envRaw)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return DEFAULT_MAX_LOG_BYTES
}

/** 文件超过 maxBytes 时轮转为 `<filePath>.1`（保留单份旧日志，兼容 Windows 覆盖语义）。 */
export async function rotateIfNeeded(filePath, maxBytes = DEFAULT_MAX_LOG_BYTES) {
  if (!(maxBytes > 0)) return false
  let info
  try { info = await stat(filePath) } catch { return false }
  if (info.size < maxBytes) return false
  const backup = `${filePath}.1`
  try { await rm(backup, { force: true }) } catch {}
  try {
    await rename(filePath, backup)
    return true
  } catch {
    return false
  }
}

export function createRecorder(file, options = {}) {
  const createdDirs = new Set()
  let queue = Promise.resolve()
  let bytesSinceCheck = Infinity

  const writeOne = async (line) => {
    const dir = typeof options.dir === 'string' && options.dir.length > 0 ? options.dir : logDir()
    const maxBytes = resolveMaxBytes(options.maxBytes)
    if (!createdDirs.has(dir)) {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      createdDirs.add(dir)
    }
    const target = join(dir, file)
    const checkThreshold = maxBytes > 0 ? Math.min(Math.max(Math.floor(maxBytes / 4), 1), 65536) : Infinity
    if (maxBytes > 0 && bytesSinceCheck >= checkThreshold) {
      await rotateIfNeeded(target, maxBytes)
      bytesSinceCheck = 0
    }
    await appendFile(target, line, { mode: 0o600 })
    bytesSinceCheck += Buffer.byteLength(line, 'utf8')
  }

  const record = (entry) => {
    let line
    try {
      line = JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n'
    } catch {
      return
    }
    queue = queue.then(() => writeOne(line)).catch(() => {})
  }
  record.flush = () => queue
  return record
}
