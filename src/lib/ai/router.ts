// Keep the OpenAI-compatible wire protocol in the provider column.
// Namespace gateway models to distinguish them from direct API calls.
export const routerModels = [
  'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openai/gpt-5.4-mini',
  'anthropic/claude-haiku-4.5', 'deepseek/deepseek-v3.2',
]
export const routerPrefix = 'openrouter:'
export const viaRouter = (model: string) => model.startsWith(routerPrefix)
