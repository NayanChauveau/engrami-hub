import type { ResponsiveImageData } from '@/core/media/responsive'

/**
 * A public image with its sizes (srcset): the browser picks the smallest that fills `sizes`.
 * A plain <img>: next/image would either resize again on the server or, unoptimized, drop the
 * srcset. `priority` for the first image seen (no lazy loading, high fetch priority).
 */
export function ResponsiveImage({
  image,
  alt,
  sizes,
  className,
  priority = false,
  draggable,
}: {
  image: ResponsiveImageData
  alt: string
  sizes: string
  className?: string
  priority?: boolean
  draggable?: boolean
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- The sizes are made on upload (Media.imageSizes).
    <img
      src={image.src}
      {...(image.srcSet ? { srcSet: image.srcSet, sizes } : {})}
      alt={alt}
      width={image.width}
      height={image.height}
      className={className}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      {...(draggable === undefined ? {} : { draggable })}
    />
  )
}
