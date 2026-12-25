import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ImageSize } from 'payload'
import {
  ORIGINAL_MAX,
  RESPONSIVE_QUALITY,
  RESPONSIVE_SIZES,
  responsiveImage,
} from '../src/core/media/responsive'
import { Media } from '../src/core/payload/collections/Media'

const size = (name: string, width: number) => ({ filename: `${name}.webp`, width, height: width })

void test('a large image offers its sizes, smallest first, the original last only if wider', () => {
  const image = responsiveImage({
    filename: 'dessin.png',
    width: 2400,
    height: 3000,
    sizes: { large: size('l', 1600), small: size('s', 640), medium: size('m', 1024) },
  })
  assert.deepEqual(image, {
    src: '/api/media/file/dessin.png',
    srcSet:
      '/api/media/file/s.webp 640w, /api/media/file/m.webp 1024w, ' +
      '/api/media/file/l.webp 1600w, /api/media/file/dessin.png 2400w',
    width: 2400,
    height: 3000,
  })
})

void test('sizes an original was too narrow for are skipped; a lone version has no srcset', () => {
  const small = responsiveImage({
    filename: 'petit.png',
    width: 800,
    height: 600,
    sizes: { small: size('s', 640), medium: { filename: null }, large: null },
  })
  assert.equal(small?.srcSet, '/api/media/file/s.webp 640w, /api/media/file/petit.png 800w')
  const tiny = responsiveImage({ filename: 'mini.png', width: 300, height: 300, sizes: {} })
  assert.equal(tiny?.srcSet, '')
  assert.equal(tiny.src, '/api/media/file/mini.png')
  // A size as wide as the original (no enlargement): the original is not listed twice.
  const exact = responsiveImage({ filename: 'o.png', width: 640, sizes: { small: size('s', 640) } })
  assert.equal(exact?.srcSet, '')
})

void test('no file, no image; no dimensions, the fallback box; names are URL-encoded', () => {
  assert.equal(responsiveImage(null), null)
  assert.equal(responsiveImage({ filename: null }), null)
  const image = responsiveImage({ filename: 'mon dessin.png' }, { width: 10, height: 20 })
  assert.equal(image?.src, '/api/media/file/mon%20dessin.png')
  assert.equal(image.width, 10)
  assert.equal(image.height, 20)
})

void test('uploads cap the original and make every size in WebP, without enlarging', () => {
  const upload = Media.upload
  assert.ok(upload && typeof upload === 'object')
  assert.deepEqual(upload.resizeOptions, {
    width: ORIGINAL_MAX,
    height: ORIGINAL_MAX,
    fit: 'inside',
    withoutEnlargement: true,
  })
  for (const { name, width } of RESPONSIVE_SIZES) {
    const made: ImageSize | undefined = upload.imageSizes?.find((entry) => entry.name === name)
    assert.ok(made, name)
    assert.equal(made.width, width)
    assert.equal(made.height, undefined, 'the height follows the proportions')
    assert.equal(made.withoutEnlargement, true)
    assert.deepEqual(made.formatOptions, {
      format: 'webp',
      options: { quality: RESPONSIVE_QUALITY },
    })
  }
})
