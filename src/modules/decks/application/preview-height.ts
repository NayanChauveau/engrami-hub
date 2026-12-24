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
