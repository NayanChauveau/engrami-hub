// Série 24: the folder of the site's files, one reading of MEDIA_DIR (mediaDirectory) for the
// kit and its sites, instead of each upload, store and export with its own default.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { DEFAULT_MEDIA_DIR, mediaDirectory } from '../src/core/media/directory'

const withMediaDir = <T>(value: string | undefined, read: () => T): T => {
  const before = process.env['MEDIA_DIR']
  if (value === undefined) delete process.env['MEDIA_DIR']
  else process.env['MEDIA_DIR'] = value
  try {
    return read()
  } finally {
    if (before === undefined) delete process.env['MEDIA_DIR']
    else process.env['MEDIA_DIR'] = before
  }
}

void test('mediaDirectory: MEDIA_DIR absolute as it is, relative or unset from the server’s folder', () => {
  assert.equal(
    withMediaDir('/srv/site/media', () => mediaDirectory()),
    '/srv/site/media',
  )
  assert.equal(
    withMediaDir('donnees/media', () => mediaDirectory()),
    path.resolve(process.cwd(), 'donnees/media'),
  )
  assert.equal(
    withMediaDir(undefined, () => mediaDirectory()),
    path.resolve(process.cwd(), DEFAULT_MEDIA_DIR),
  )
  // An empty MEDIA_DIR is unset, never the server's folder itself.
  assert.equal(
    withMediaDir('', () => mediaDirectory()),
    path.resolve(process.cwd(), DEFAULT_MEDIA_DIR),
  )
})

void test('mediaDirectory: a subfolder or a file of the site’s files', () => {
  assert.equal(
    withMediaDir('/srv/site/media', () => mediaDirectory('private', 'portraits')),
    '/srv/site/media/private/portraits',
  )
  assert.equal(
    withMediaDir('/srv/site/media', () => mediaDirectory('photo.webp')),
    '/srv/site/media/photo.webp',
  )
})

void test('mediaDirectory: the uploads of Media are where it says, never a second reading', () => {
  const media = readFileSync('src/core/payload/collections/Media.ts', 'utf8')
  assert.match(media, /staticDir: mediaDirectory\(\)/)
  assert.doesNotMatch(media, /process\.env/)
})
