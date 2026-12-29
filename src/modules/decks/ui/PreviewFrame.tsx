'use client'
import { useEffect, useRef, useState } from 'react'
import { previewFrameHeight } from '../application/preview-height'

/**
 * One side of a card, framed: the hub's isolated preview document (`/preview/…`, see
 * preview-route.ts) in a sandbox without same-origin, so the author's card never reaches the site
 * or its cookies. The one place that frames a preview (the deck page's carousel and the suggestion
 * page's note). The document's height, posted by its own script, is taken only from this frame's
 * window (the sandbox's origin is opaque, so the origin says nothing), plus the frame's own border
 * (it is border-box); the fixed `h-96` is the fallback until then. The card's document assumes a
 * white page: `bg-preview-paper` and `[color-scheme:light]` keep it light under `.dark`. Give it a
 * `key` of its `src` so that a new note starts again at the fallback height.
 */
export function PreviewFrame({ src, title }: { src: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState<number | null>(null)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const posted = previewFrameHeight(event.data)
      if (posted === null) return
      const element = frame.current
      const win = element?.contentWindow
      if (!element || !win || event.source !== win) return
      setHeight(posted + (element.offsetHeight - element.clientHeight))
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [])
  return (
    <iframe
      ref={frame}
      src={src}
      style={height ? { height: `${height}px` } : undefined}
      sandbox="allow-scripts"
      title={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="block h-96 w-full rounded-md border border-border-strong bg-preview-paper [color-scheme:light]"
    />
  )
}
