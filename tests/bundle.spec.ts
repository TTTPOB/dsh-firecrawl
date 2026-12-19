import { readFileSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import * as toolWeb from '@deepseek-ai/dsh-tool-web'
import WebRuntime from '@deepseek-ai/dsh-web'
// @ts-expect-error js-yaml ships no declaration file in this repository.
import yaml from 'js-yaml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as bundlePlugin from '../src/bundle.ts'
import { FIRECRAWL_PROVIDER_ID, USER_AGENT } from '../src/http.ts'
import { invoke, mountTools } from './invoke.ts'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  version: string
  dsh?: { bundle?: { patch?: string } }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function stubApi() {
  const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/v2/search')) {
      return Response.json({
        success: true,
        data: { web: [{ url: 'https://result.test', title: 'Result', description: 'snippet' }] },
      })
    }
    return Response.json({
      success: true,
      data: { markdown: 'bundle fetched body', metadata: { url: 'https://page.test/', statusCode: 200 } },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('bundle manifest and patch', () => {
  it('declares a valid bundle patch pointing at the bundle entrypoint', () => {
    const patchRel = manifest.dsh?.bundle?.patch
    expect(typeof patchRel).toBe('string')
    const raw = readFileSync(new URL(`../${patchRel}`, import.meta.url), 'utf8')
    const doc = yaml.load(raw) as Array<{ insert?: Array<{ id?: string, name?: string }> }>
    expect(Array.isArray(doc)).toBe(true)
    const rows = doc.flatMap(entry => entry.insert ?? [])
    expect(rows).toEqual([{ id: 'firecrawl', name: `${manifest.name}/bundle` }])
  })

  it('keeps the request attribution header in sync with package.json', () => {
    expect(USER_AGENT).toContain(`${manifest.name}/${manifest.version}`)
  })
})

describe('bundle capability gating', () => {
  it('mounts only fetch by default and sends the current package user-agent', async () => {
    const api = stubApi()
    const ctx = new Context()
    try {
      await ctx.plugin(WebRuntime, { fetchProvider: FIRECRAWL_PROVIDER_ID })
      await ctx.plugin(bundlePlugin, { fetch: { apiKey: '<KEY>' } })
      expect(ctx.web.listProviders().fetch.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])
      expect(ctx.web.listProviders().search).toEqual([])
      await ctx.web.fetch({ url: 'https://page.test/' })
      const ua = new Headers((api.mock.calls[0]![1] as RequestInit).headers).get('user-agent')
      expect(ua).toContain(`${manifest.name}/${manifest.version}`)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('supports search-only mode through tool-web without registering fetch', async () => {
    stubApi()
    const ctx = new Context()
    try {
      await mountTools(ctx)
      await ctx.plugin(WebRuntime, { searchProvider: FIRECRAWL_PROVIDER_ID })
      await ctx.plugin(bundlePlugin, {
        search: { enabled: true, apiKey: '<KEY>' },
        fetch: { enabled: false },
      })
      await ctx.plugin(toolWeb, { search: true, fetch: true })
      expect(ctx.web.listProviders().search.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])
      expect(ctx.web.listProviders().fetch).toEqual([])
      const searched = await invoke(ctx, 'web_search', { queries: ['hello'] })
      expect(searched.isError, JSON.stringify(searched.content)).toBe(false)
      const fetched = await invoke(ctx, 'web_fetch', { url: 'https://page.test/' })
      expect(fetched.isError).toBe(true)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('stays active without ctx.web when both capabilities are disabled', async () => {
    const ctx = new Context()
    try {
      const fiber = await ctx.plugin(bundlePlugin, {
        search: { enabled: false },
        fetch: { enabled: false },
      })
      expect(fiber.state).toBe(2) // FiberState.ACTIVE
      await ctx.plugin(WebRuntime)
      expect(ctx.web.listProviders().search).toEqual([])
      expect(ctx.web.listProviders().fetch).toEqual([])
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('forwards distinct search and fetch config and mounts late after ctx.web', async () => {
    const api = stubApi()
    const ctx = new Context()
    try {
      const maxBodyChars = 6
      const limit = 3
      await ctx.plugin(bundlePlugin, {
        search: { enabled: true, apiKey: '<SEARCH_KEY>', limit },
        fetch: { enabled: true, apiKey: '<FETCH_KEY>', maxBodyChars },
      })
      await ctx.plugin(WebRuntime, {
        searchProvider: FIRECRAWL_PROVIDER_ID,
        fetchProvider: FIRECRAWL_PROVIDER_ID,
      })
      await ctx.web.search({ query: 'q' })
      const searchCall = api.mock.calls.find(([url]) => String(url).endsWith('/v2/search'))!
      expect(JSON.parse(String((searchCall[1] as RequestInit).body))).toMatchObject({ limit })
      expect(new Headers((searchCall[1] as RequestInit).headers).get('authorization')).toBe('Bearer <SEARCH_KEY>')

      const fetched = await ctx.web.fetch({ url: 'https://page.test/' })
      expect(fetched.body.content).toHaveLength(maxBodyChars)
      expect(fetched.truncated).toBe(true)
      const fetchCall = api.mock.calls.find(([url]) => String(url).endsWith('/v2/scrape'))!
      expect(new Headers((fetchCall[1] as RequestInit).headers).get('authorization')).toBe('Bearer <FETCH_KEY>')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('propagates launch-environment credentials and lets explicit empty key suppress fallback', async () => {
    const api = stubApi()
    const ctx = new Context()
    try {
      ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([{
        source: 'process',
        values: { FIRECRAWL_API_KEY: '<ENV_KEY>' },
      }]))
      await ctx.plugin(WebRuntime, {
        searchProvider: FIRECRAWL_PROVIDER_ID,
        fetchProvider: FIRECRAWL_PROVIDER_ID,
      })
      const first = await ctx.plugin(bundlePlugin, {
        search: { enabled: true },
        fetch: { enabled: true, apiKey: '' },
      })
      await ctx.web.search({ query: 'q' })
      expect(new Headers((api.mock.calls[0]![1] as RequestInit).headers).get('authorization')).toBe('Bearer <ENV_KEY>')
      await expect(ctx.web.fetch({ url: 'https://page.test/' }))
        .rejects.toMatchObject({ code: 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE' })
      expect(api).toHaveBeenCalledTimes(1)
      await first.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('forwards distinct apiKeyEnv references to search and fetch and tracks updates', async () => {
    const api = stubApi()
    const ctx = new Context()
    const stored = new Map<string, string>([
      ['SEARCH_REF', 'fc-bundle-search-1'],
      ['FETCH_REF', 'fc-bundle-fetch-1'],
    ])
    try {
      ctx.provide('credentials', {
        resolve: async (ref: string) => {
          const value = stored.get(ref)
          return value === undefined ? undefined : { value, source: 'file' }
        },
        describe: async (ref: string) => ({ configured: stored.has(ref), writable: true }),
      } as never)
      await ctx.plugin(WebRuntime, {
        searchProvider: FIRECRAWL_PROVIDER_ID,
        fetchProvider: FIRECRAWL_PROVIDER_ID,
      })
      await ctx.plugin(bundlePlugin, {
        search: { enabled: true, apiKeyEnv: 'SEARCH_REF' },
        fetch: { enabled: true, apiKeyEnv: 'FETCH_REF' },
      })
      await ctx.web.search({ query: 'q' })
      await ctx.web.fetch({ url: 'https://page.test/' })
      expect(new Headers((api.mock.calls[0]![1] as RequestInit).headers).get('authorization'))
        .toBe('Bearer fc-bundle-search-1')
      expect(new Headers((api.mock.calls[1]![1] as RequestInit).headers).get('authorization'))
        .toBe('Bearer fc-bundle-fetch-1')

      stored.set('SEARCH_REF', 'fc-bundle-search-2')
      stored.set('FETCH_REF', 'fc-bundle-fetch-2')
      await ctx.web.search({ query: 'q2' })
      await ctx.web.fetch({ url: 'https://page.test/2' })
      expect(new Headers((api.mock.calls[2]![1] as RequestInit).headers).get('authorization'))
        .toBe('Bearer fc-bundle-search-2')
      expect(new Headers((api.mock.calls[3]![1] as RequestInit).headers).get('authorization'))
        .toBe('Bearer fc-bundle-fetch-2')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('disposes both providers cleanly and remounts without duplicates', async () => {
    stubApi()
    const ctx = new Context()
    try {
      await ctx.plugin(WebRuntime, {
        searchProvider: FIRECRAWL_PROVIDER_ID,
        fetchProvider: FIRECRAWL_PROVIDER_ID,
      })
      const config = {
        search: { enabled: true, apiKey: '<KEY>' },
        fetch: { enabled: true, apiKey: '<KEY>' },
      }
      const first = await ctx.plugin(bundlePlugin, config)
      expect(ctx.web.listProviders().search.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])
      expect(ctx.web.listProviders().fetch.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])

      await first.dispose()
      expect(ctx.web.listProviders().search).toEqual([])
      expect(ctx.web.listProviders().fetch).toEqual([])
      await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_CONFIGURED_MISSING' })
      await expect(ctx.web.fetch({ url: 'https://page.test/' })).rejects.toMatchObject({ code: 'WEB_PROVIDER_CONFIGURED_MISSING' })

      const second = await ctx.plugin(bundlePlugin, config)
      expect(ctx.web.listProviders().search.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])
      expect(ctx.web.listProviders().fetch.map(p => p.id)).toEqual([FIRECRAWL_PROVIDER_ID])
      await expect(ctx.web.fetch({ url: 'https://page.test/' })).resolves.toMatchObject({ statusCode: 200 })
      await second.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})