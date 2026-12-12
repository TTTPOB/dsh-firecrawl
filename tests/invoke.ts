import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import AgentRegistry, { type Agent, agentEvents } from '@deepseek-ai/dsh-agent'
import SessionData from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPromptRuntime from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect } from 'vitest'

/** Mount the services tool-web uses, without a model provider or persistent store. */
export async function mountTools(ctx: Context) {
  await ctx.plugin(SessionData)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPromptRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
}

/** Announce only the model route and session context the Web tools consult. */
export async function caller(ctx: Context) {
  const current = () => ({ provider: 'test', model: 'test' })
  const agent = { model: { current }, session: { requestContext: current } } as Agent
  await agentEvents(ctx, agent).serial('agent/created', { source: 'startup' })
  return agent
}

/** Dispatch through the current root registry outside a model turn. */
export async function invoke(ctx: Context, name: string, args: unknown) {
  const id = ToolCallId(randomUUID())
  const batch = await ctx.tools.execute({
    agent: await caller(ctx),
    calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
  })
  expect(batch.results).toHaveLength(1)
  expect(batch.results[0]!.callId).toBe(id)
  return batch.results[0]!.result
}
