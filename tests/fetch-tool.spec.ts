import { Context } from '@deepseek-ai/cordis'
import * as toolWeb from '@deepseek-ai/dsh-tool-web'
import WebRuntime from '@deepseek-ai/dsh-web'
import { expect, it, vi } from 'vitest'
import * as fetchPlugin from '../src/fetch.ts'
import { invoke, mountTools } from './invoke.ts'

it('dispatches web_fetch without Firecrawl search and respects provider disposal', async () => {
  const ctx = new Context()
  const scrape = vi.fn(async () => Response.json({
    success: true, data: { markdown: 'standalone body', metadata: { statusCode: 200 } },
  }))
  vi.stubGlobal('fetch', scrape)
  try {
    await mountTools(ctx)
    await ctx.plugin(WebRuntime, { fetchProvider: 'firecrawl' })
    const provider = await ctx.plugin(fetchPlugin, { apiKey: '<API_KEY>', maxBodyChars: 10 })
    await ctx.plugin(toolWeb, { search: false, fetch: true })
    const url = 'https://example.test/one'
    const fetched = await invoke(ctx, 'web_fetch', { url })
    expect(fetched.isError, JSON.stringify(fetched.content)).toBe(false)
    expect(fetched.value).toMatchObject({ body: { content: 'standalone' }, truncated: true })
    await provider.dispose()
    expect((await invoke(ctx, 'web_fetch', { url })).isError).toBe(true)
    expect(scrape).toHaveBeenCalledOnce()
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  }
})
