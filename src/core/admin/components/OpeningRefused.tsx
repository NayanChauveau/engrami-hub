import type { UIFieldServerProps } from 'payload'
import {
  closedDespiteUntickedBox,
  currentOpeningRefusals,
} from '@/core/payload/globals/SiteSettings'

type Props = Pick<UIFieldServerProps, 'payload'> & {
  user?: UIFieldServerProps['user'] | null
  data?: UIFieldServerProps['data']
}

/**
 * Above the maintenance box of the site settings: the box is unticked, but visitors still see the
 * maintenance page because a module refuses the opening now (Stripe back in test mode, for
 * example). Says so, with each reason, instead of letting the box look open (rule MNT-006). The
 * page refreshes after a save (TranslationRefresh of the translation status field).
 */
export function OpeningRefused({ payload, user, data }: Props) {
  if (!user) return null
  const maintenance: unknown = Reflect.get(data ?? {}, 'maintenance')
  const reasons = closedDespiteUntickedBox(
    typeof maintenance === 'boolean' ? maintenance : null,
    currentOpeningRefusals(payload),
  )
  if (!reasons.length) return null
  return (
    <aside
      role="alert"
      style={{
        margin: '0 0 20px',
        padding: '12px 16px',
        background: 'var(--theme-error-100)',
        border: '1px solid var(--theme-error-500)',
        borderRadius: 4,
        color: 'var(--theme-error-900, var(--theme-text))',
        fontSize: 13,
      }}
    >
      <strong>
        Le site est fermé au public, même si la case « Site en maintenance » est décochée.
      </strong>{' '}
      Les visiteurs voient la page « Bientôt disponible », pour cette raison :
      <ul style={{ margin: '6px 0', paddingLeft: 20 }}>
        {reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      Le site se rouvre de lui-même dès que c’est réglé. L’équipe et les comptes de test voient
      toujours le vrai site.
    </aside>
  )
}
