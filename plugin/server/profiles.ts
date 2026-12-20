import { models, thinking } from '../shared/model.ts'

// Paseo copies the launch fields, not the profile ID. Match only a creation-time
// system prompt, never a title, a user's first message or a shared model ID.
export const profilePrefix = '[paseo-flow:v1:'
export const profiles = (['lead', 'supervisor'] as const).map((role) => ({
  id: 'paseo-flow-' + role,
  name: role === 'lead' ? 'Flow · Lead' : 'Flow · Supervisor',
  provider: 'pi',
  model: models[role],
  thinkingOptionId: thinking(role),
  systemPrompt: `${profilePrefix}${role}] Requires the Paseo Flow plugin. If flow_status is absent, stop without using tools and ask to enable Paseo Flow and start a new chat.`,
  notes:
    role === 'lead'
      ? 'Một repo · triển khai và kiểm tra trong workspace này.'
      : 'Nhiều repo · phối hợp các Lead và nghiệm thu hành trình tích hợp.',
}))
