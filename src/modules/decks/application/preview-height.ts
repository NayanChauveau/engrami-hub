/** The message a preview document posts to the page that frames it, with its content height. */
export const PREVIEW_HEIGHT_MESSAGE = 'engrami-preview-height'

/**
 * The hub's own script, the only one a preview document may run: its sha256 is the `script-src` of
 * the policy (card scripts have another hash and stay blocked). Its text is the security boundary:
 * change it and the hash changes with it; it must never contain `</script`, `<!--` or a backtick.
 *
 * It reads `document`, `window.parent` and `ResizeObserver` once, in `<head>`, before any card
 * markup exists to shadow those names. It measures the `<html>` box, not `scrollHeight` (never
 * smaller than the frame, so a short card could not shrink it), and posts only a changed height,
 * so a card whose CSS ties its height to the viewport settles. The target is `'*'`: the sandboxed
 * document has an opaque origin and cannot name the page's, and a height is no secret.
 */
export const PREVIEW_HEIGHT_SCRIPT = `(function () {
  var root = document.documentElement
  var target = window.parent
  var last = -1
  function post() {
    var height = Math.ceil(root.getBoundingClientRect().height)
    if (height === last) return
    last = height
    target.postMessage({ type: 'engrami-preview-height', height: height }, '*')
  }
  window.addEventListener('load', post)
  if (typeof ResizeObserver === 'function') new ResizeObserver(post).observe(root)
})()`

export const PREVIEW_MIN_HEIGHT = 160
export const PREVIEW_MAX_HEIGHT = 1200

/**
 * The height a frame should take for a message its document posted, or `null` when `data` is not
 * the hub's message (wrong type, or a height that is not a finite number above 0). Clamped so a
 * card cannot collapse its frame or stretch it without end; a clamped frame scrolls inside itself.
 */
export function previewFrameHeight(data: unknown): number | null {
  if (typeof data !== 'object' || data === null) return null
  const { type, height } = data as { type?: unknown; height?: unknown }
  if (type !== PREVIEW_HEIGHT_MESSAGE) return null
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return null
  return Math.min(PREVIEW_MAX_HEIGHT, Math.max(PREVIEW_MIN_HEIGHT, Math.ceil(height)))
}
