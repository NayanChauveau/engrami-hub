/**
 * A heading between the fields of a form, with a sentence under it: a `ui` field whose component is
 * `{ path: '/core/admin/components/SectionTitle#SectionTitle', clientProps: { title, text } }`.
 */
export function SectionTitle({ title, text }: { title: string; text?: string }) {
  return (
    <div style={{ marginTop: 'calc(var(--base) * 1.5)' }}>
      <h3 style={{ margin: 0 }}>{title}</h3>
      {text ? (
        <p style={{ margin: 'calc(var(--base) / 4) 0 0', color: 'var(--theme-elevation-500)' }}>
          {text}
        </p>
      ) : null}
    </div>
  )
}
