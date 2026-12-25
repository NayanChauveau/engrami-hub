// The images served without srcset or a modern format (scripts/qualite/images.mjs), read in the code.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  KIT_PRIVATE,
  PUBLIC_LIMIT,
  publicFindings,
  tagFindings,
  uploadFindings,
  withoutComments,
} from '../scripts/qualite/images.mjs'

void test('an upload collection of images needs several widths, and one of them modern', () => {
  const found = uploadFindings(
    [
      {
        path: 'Photos.ts',
        text: "export const Photos = {\n  slug: 'photos',\n  upload: {\n    staticDir: 'x',\n    mimeTypes: ['image/jpeg'],\n  },\n}",
      },
      {
        path: 'Media.ts',
        text: "slug: 'media',\nupload: { mimeTypes: ['image/*'], imageSizes: [{ name: 'a', width: 480, formatOptions: { format: 'webp' } }] }",
      },
      {
        path: 'Jpeg.ts',
        text: "slug: 'jpeg',\nupload: { staticDir: 'x', imageSizes: [{ name: 'a', width: 480 }] }",
      },
      {
        path: 'Docs.ts',
        text: "slug: 'docs',\nupload: { staticDir: 'x', mimeTypes: ['application/pdf'] }",
      },
      { path: 'config.ts', text: 'upload: { limits: { fileSize: 10 } }' },
      { path: 'Uploads.ts', text: "slug: 'customer-photos',\nupload: { staticDir: 'x' }" },
    ],
    KIT_PRIVATE,
  )
  assert.deepEqual(
    found.map((f) => `${f.collection} ${f.endroit}`),
    ['photos Photos.ts:3', 'jpeg Jpeg.ts:2'],
  )
  assert.match(found[0]?.constat ?? '', /une seule largeur/)
  assert.match(found[1]?.constat ?? '', /ni WebP ni AVIF/)
})

void test('an <img> without srcSet is found, not one in a comment, an SVG, a data URL or the administration', () => {
  const found = tagFindings([
    {
      path: 'src/ui/Card.tsx',
      text: '// A plain <img> here\n<img src={url} alt="" />\n<img src="/logo.svg" alt="" />\n<img {...(srcSet ? { srcSet } : {})} src={u} />\n<Image src={u} unoptimized alt="" />',
    },
    { path: 'src/core/admin/components/Logo.tsx', text: '<img src={u} />' },
  ])
  assert.deepEqual(
    found.map((f) => f.endroit),
    ['src/ui/Card.tsx:2', 'src/ui/Card.tsx:5'],
  )
  assert.equal(withoutComments('a /* b\nc */ d // e').split('\n').length, 2)
})

void test('a heavy JPEG, PNG or GIF of public/ is found; a light one, a WebP or an SVG is not', () => {
  assert.deepEqual(
    publicFindings([
      { path: 'public/hero.jpg', bytes: PUBLIC_LIMIT + 1 },
      { path: 'public/small.png', bytes: 1000 },
      { path: 'public/hero.webp', bytes: PUBLIC_LIMIT * 4 },
      { path: 'public/plan.svg', bytes: PUBLIC_LIMIT * 4 },
    ]).map((f) => f.endroit),
    ['public/hero.jpg'],
  )
})
