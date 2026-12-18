#!/usr/bin/env node
/**
 * Pack the real tarball and assert what ships. A published plugin is installed
 * by resolution, so a missing build artifact is a runtime failure at a user's
 * machine, not a build failure here.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// --ignore-scripts: `prepare` would rebuild and write its progress to the same
// stdout we are parsing. `pnpm run check` has already built by this point.
const packed = JSON.parse(execFileSync(
  'npm',
  ['pack', '--dry-run', '--json', '--ignore-scripts'],
  { cwd: root, encoding: 'utf8' },
))
const shipped = new Set(packed[0].files.map(file => file.path))
const failures = []

// Every declared export target must actually be in the tarball.
for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
  for (const target of typeof entry === 'string' ? [entry] : Object.values(entry)) {
    const path = target.replace(/^\.\//, '')
    const present = path.includes('*')
      ? [...shipped].some(file => file.startsWith(path.split('*')[0]) && file.endsWith(path.split('*')[1]))
      : shipped.has(path)
    if (!present) failures.push(`export "${subpath}" points at ${path}, which is not in the tarball`)
  }
}

if (!shipped.has('LICENSE')) failures.push('LICENSE is not in the tarball')

// Bundle patch must be declared and included in the tarball.
const bundlePatch = manifest.dsh?.bundle?.patch
if (typeof bundlePatch === 'string') {
  const target = bundlePatch.replace(/^\.\//, '')
  if (!shipped.has(target)) failures.push(`dsh.bundle.patch points at ${target}, which is not in the tarball`)
} else {
  failures.push('package.json must declare dsh.bundle.patch')
}

// Metadata is resolved from the complete plugin specifier, including /fetch and /bundle.
for (const prefix of ['', '/fetch', '/bundle']) {
  for (const language of ['en', 'zh']) {
    const target = manifest.exports['.' + prefix + '/locale/*.json'].replace('*', language).replace(/^\.\//, '')
    if (!shipped.has(target)) failures.push(`missing ${prefix || '/'} locale ${language}`)
    const locale = JSON.parse(readFileSync(join(root, target), 'utf8'))
    if (!locale.meta?.title || !locale.meta?.description) failures.push(`incomplete metadata ${target}`)
  }
  const icon = manifest.exports['.' + prefix + '/icon'].replace(/^\.\//, '')
  if (!shipped.has(icon)) failures.push(`missing ${prefix || '/'} icon`)
}

// Sources and tests are build inputs, not runtime artifacts.
for (const path of shipped) {
  if (path.startsWith('src/') || path.startsWith('tests/') || path.startsWith('scripts/')) {
    failures.push(`${path} should not ship`)
  }
}

if (failures.length > 0) {
  for (const failure of failures) process.stderr.write(`check-package: ${failure}\n`)
  process.exit(1)
}
process.stdout.write(`check-package: ok (${shipped.size} files, ${(packed[0].unpackedSize / 1024).toFixed(1)} kB unpacked)\n`)
