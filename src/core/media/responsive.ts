// Public images in several widths: Payload makes them on upload (Media.imageSizes, sharp), the
// pages hand them to the browser as a srcset so a phone downloads the small one. Pure.

/** The widths made on upload, in WebP; an original narrower than one of them skips it. */
export const RESPONSIVE_SIZES = [
  { name: 'small', width: 640 },
  { name: 'medium', width: 1024 },
  { name: 'large', width: 1600 },
] as const

/** WebP quality of the sizes: the Squoosh / TinyPNG range, visually lossless for drawings. */
export const RESPONSIVE_QUALITY = 78

/** The original is kept up to this size (longest side), re-encoded on upload. */
export const ORIGINAL_MAX = 2400

export const mediaURL = (filename: string) => `/api/media/file/${encodeURIComponent(filename)}`

interface StoredSize {
  filename?: string | null
  width?: number | null
  height?: number | null
}

/** What a page receives from the `media` collection (depth ≥ 1). */
export interface MediaLike extends StoredSize {
  sizes?: Partial<Record<string, StoredSize | null | undefined>> | null
}

export interface ResponsiveImageData {
  /** The largest version: what a browser without srcset support shows. */
  src: string
  /** « url 640w, url 1024w, … », smallest first; empty when there is a single version. */
  srcSet: string
  width: number
  height: number
}

/**
 * The versions of an image a browser may choose from: the sizes made on upload, then the
 * original. Null without a file. `fallback` gives the box when the record has no dimensions.
 */
export function responsiveImage(
  media: MediaLike | null | undefined,
  fallback = { width: 900, height: 1100 },
): ResponsiveImageData | null {
  if (!media?.filename) return null
  const width = media.width ?? fallback.width
  const height = media.height ?? fallback.height
  const candidates: { url: string; width: number }[] = []
  for (const size of RESPONSIVE_SIZES) {
    const stored = media.sizes?.[size.name]
    if (stored?.filename && stored.width)
      candidates.push({ url: mediaURL(stored.filename), width: stored.width })
  }
  const original = { url: mediaURL(media.filename), width }
  if (!candidates.some((candidate) => candidate.width >= width)) candidates.push(original)
  candidates.sort((a, b) => a.width - b.width)
  const unique = candidates.filter(
    (candidate, index) => index === 0 || candidate.width !== candidates[index - 1]?.width,
  )
  return {
    src: original.url,
    srcSet: unique.length > 1 ? unique.map((c) => `${c.url} ${String(c.width)}w`).join(', ') : '',
    width,
    height,
  }
}
