/** A local return address, constrained to the requested language, including after URL decoding. */
export function isSafeReturn(path: unknown, locale: string): path is string {
  if (typeof path !== 'string' || path.length > 300 || !path.startsWith(`/${locale}/`)) return false
  let decoded = path
  try {
    for (let i = 0; i < 3; i++) {
      if (decoded.includes('//') || /[\\\u0000-\u0020\u007f]/.test(decoded)) return false
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    }
    const url = new URL(decoded, 'https://return.invalid')
    return (
      url.origin === 'https://return.invalid' &&
      url.pathname.startsWith(`/${locale}/`) &&
      !decoded.includes('//') &&
      !/[\\\u0000-\u0020\u007f]/.test(decoded)
    )
  } catch {
    return false
  }
}
