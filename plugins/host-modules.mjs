import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findHostPackage } from './chat-answer-fix.mjs?v=0.2.28'

const SELF_ANCHOR = fileURLToPath(new URL('./host-modules.mjs', import.meta.url))

export function parseEntries(text, include, registryDir) {
  if (typeof include.parseEntryYaml === 'function') return include.parseEntryYaml(text)
  if (!include.entryListSchema) throw new Error('Missing Cordis entry YAML parser')
  const yaml = createRequire(join(registryDir, 'package.json'))('js-yaml')
  return yaml.load(text, { schema: include.entryListSchema })
}

/** Read optional Cordis `profileContext` service without adding a hard inject requirement. */
export function readProfileContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return undefined
  if (typeof ctx.get === 'function') {
    try {
      const pc = ctx.get('profileContext')
      if (pc && typeof pc === 'object') return pc
    } catch {}
  }
  try {
    const pc = ctx.profileContext
    if (pc && typeof pc === 'object') return pc
  } catch {}
  return undefined
}

/** Collect ordered host resolution anchors, preferring `ctx.profileContext.installAnchor`. */
export function hostAnchors(ctxOrEntry) {
  if (typeof ctxOrEntry === 'string') {
    return ctxOrEntry ? [ctxOrEntry] : [process.argv[1], SELF_ANCHOR].filter(Boolean)
  }
  const raw = []
  if (Array.isArray(ctxOrEntry)) {
    raw.push(...ctxOrEntry)
  } else {
    const pc = readProfileContext(ctxOrEntry)
    if (pc?.installAnchor) raw.push(pc.installAnchor)
    if (pc?.dir) raw.push(join(pc.dir, 'package.json'))
    if (process.env.DSH_INSTALL_ANCHOR) raw.push(process.env.DSH_INSTALL_ANCHOR)
    if (process.argv[1]) raw.push(process.argv[1])
    raw.push(SELF_ANCHOR)
  }
  return [...new Set(raw.filter((x) => typeof x === 'string' && x.length > 0))]
}

export const hostDirectory = (name, ctxOrEntry) => findHostPackage(hostAnchors(ctxOrEntry), name)
export function hostImport(name, ctxOrEntry) {
  const directory = hostDirectory(name, ctxOrEntry)
  return import(pathToFileURL(createRequire(join(directory, 'package.json')).resolve(`@deepseek-ai/${name}`)).href)
}

/** Safe wrapper around `hostImport` that returns `undefined` instead of throwing when a host package is absent or renamed. */
export async function tryHostImport(name, ctxOrEntry, onError) {
  try {
    return await hostImport(name, ctxOrEntry)
  } catch (error) {
    try { onError?.(error) } catch {}
    return undefined
  }
}

/**
 * Build a Cordis / schemastery `Config` schema when the running host exposes `@deepseek-ai/schemastery`.
 * Returns `undefined` cleanly in standalone test runs or if a future DSH release changes schemastery.
 */
export async function optionalSchema(build, ctxOrEntry, onError) {
  const mod = await tryHostImport('schemastery', ctxOrEntry, onError)
  const z = mod?.default ?? mod
  if (!z || typeof z.object !== 'function') return undefined
  try {
    return build(z)
  } catch (error) {
    try { onError?.(error) } catch {}
    return undefined
  }
}
