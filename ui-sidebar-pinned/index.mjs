import { hostImport } from '../plugins/host-modules.mjs?v=0.2.26-dev.3'

const { default: z } = await hostImport('schemastery')

export const name = 'dsh-runtime-tuning-sidebar-pinned'
export const Config = z.object({ enabled: z.boolean().default(true) })

export function apply() {}
