import { defineRpc } from '@getpaseo/plugin'
import { z } from 'zod'
import { controls, type Board } from './model.ts'
export const panel = defineRpc({
  name: 'flow-panel',
  input: controls,
  output: z.object({ board: z.custom<Board>(), agent: z.string().optional() }),
})

export const imageRpc = defineRpc({
  name: 'flow-image',
  input: z.strictObject({ workspace: z.string(), goal: z.uuid(), bundle: z.uuid(), file: z.string() }),
  output: z.string(),
})
