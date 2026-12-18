/**
 * `@firecrawl/dsh-firecrawl/bundle`: single profile-bundle row that mounts the
 * search and/or fetch sub-plugins independently according to config.
 *
 * Keeping this row free of a top-level `web` injection lets a deployment keep
 * the bundle row active even when both capabilities are disabled (for example
 * when the profile disables `ctx.web`). When either capability is enabled, the
 * matching sub-plugin mounts under `ctx.inject(['web'], ...)` so disposing this
 * fiber cleanly unregisters every provider it created.
 *
 * @module @firecrawl/dsh-firecrawl/bundle
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as fetchPlugin from './fetch.ts'
import * as searchPlugin from './index.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'firecrawl-bundle'

/** Search sub-plugin config plus an independent enable toggle. */
export interface SearchBundleConfig extends searchPlugin.Config {
  /** Mount the Firecrawl search provider. Defaults to false. */
  enabled?: boolean
}

/** Fetch sub-plugin config plus an independent enable toggle. */
export interface FetchBundleConfig extends fetchPlugin.Config {
  /** Mount the Firecrawl fetch provider. Defaults to true. */
  enabled?: boolean
}

/** Bundle config controlling which Firecrawl capabilities are mounted. */
export interface Config {
  search?: SearchBundleConfig
  fetch?: FetchBundleConfig
}

type ResolvedSearchBundleConfig = {
  enabled: boolean
} & searchPlugin.Config

type ResolvedFetchBundleConfig = {
  enabled: boolean
} & fetchPlugin.Config

interface ResolvedConfig {
  search: ResolvedSearchBundleConfig
  fetch: ResolvedFetchBundleConfig
}

/** Schema reused directly from the search and fetch sub-plugins. */
export const Config: z<Config, ResolvedConfig> = z.object({
  search: z.object({
    enabled: z.boolean().default(false),
    ...(searchPlugin.Config as unknown as { dict: Record<string, z<unknown>> }).dict,
  }).default({ enabled: false }),
  fetch: z.object({
    enabled: z.boolean().default(true),
    ...(fetchPlugin.Config as unknown as { dict: Record<string, z<unknown>> }).dict,
  }).default({ enabled: true }),
}) as unknown as z<Config, ResolvedConfig>

/** Mount the enabled Firecrawl sub-plugins once `ctx.web` is available. */
export function apply(ctx: Context, config: ResolvedConfig): void {
  const { enabled: searchEnabled, ...searchConfig } = config.search
  const { enabled: fetchEnabled, ...fetchConfig } = config.fetch
  if (!searchEnabled && !fetchEnabled) return
  ctx.inject(['web'], (webCtx) => {
    if (searchEnabled) webCtx.plugin(searchPlugin, searchConfig)
    if (fetchEnabled) webCtx.plugin(fetchPlugin, fetchConfig)
  })
}