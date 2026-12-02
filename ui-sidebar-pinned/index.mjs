import { optionalSchema } from '../plugins/host-modules.mjs?v=0.2.27'

export const name = 'dsh-runtime-tuning-sidebar-pinned'
export const Config = await optionalSchema((z) => z.object({
  enabled: z.boolean()
    .default(true)
    .description(
      '启用左侧栏项目与会话混合置顶分区，并修复 Windows / WSL 工作区拖拽排序。 / ' +
      'Enable the unified pinned projects/sessions section in the left sidebar and workspace drag-reorder fixes.',
    ),
}))

export function apply() {}
