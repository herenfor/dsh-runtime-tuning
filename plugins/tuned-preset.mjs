// Keep the official preset lifecycle and schema; only anchor our own child module.
import { hostImport } from './host-modules.mjs?v=0.2.29'
import { resolvePresetConfig } from './tool-use-prompt.mjs?v=0.2.29'

const { default: OfficialPreset } = await hostImport('dsh-agent-preset')
const legacy = Boolean((await hostImport('dsh-session')).SessionStore)

// Adapt only stock rows, including presets saved before the document rename.
export function hostPlugins(plugins, legacy) {
  return plugins.flatMap(row => {
    if (legacy) {
      if (row.id === 'tool-cordis' && row.name === '@deepseek-ai/dsh-tool-cordis') return []
      if (row.id === 'tool-document' && row.name === '@deepseek-ai/dsh-tool-document') {
        return { ...row, id: 'tool-office', name: '@deepseek-ai/dsh-tool-office' }
      }
      if (row.id === 'tool-fs' && row.name === '@deepseek-ai/dsh-tool-fs' && !row.config) {
        return { ...row, config: { applyPatch: false } }
      }
    } else if (row.id === 'tool-office' && row.name === '@deepseek-ai/dsh-tool-office') {
      return { ...row, id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' }
    }
    return row
  })
}

export default class RuntimeTuningPreset extends OfficialPreset {
  constructor(ctx, config) {
    super(ctx, resolvePresetConfig({ ...config, plugins: hostPlugins(config.plugins, legacy) }))
  }
}
