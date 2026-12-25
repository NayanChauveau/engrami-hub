import { Button } from '@payloadcms/ui'
import type { AdminViewServerProps } from 'payload'
import { unauthorizedExit } from '@/core/admin/admin-guard'
import { AdminSignInButton } from '@/core/admin/components/AdminSignInButton'
import { accessMessagesFor } from '@/core/admin/messages'
import { site } from '@/core/site'

/**
 * Payload's unauthorized view (same heading, text and classes), whose button suits the session:
 * see unauthorizedExit.
 */
export function UnauthorizedView({ initPageResult }: AdminViewServerProps) {
  const {
    permissions,
    req: { i18n, payload, user },
  } = initPageResult
  const messages = accessMessagesFor(i18n.language)
  const exit = unauthorizedExit(
    user,
    {
      adminRoute: payload.config.routes.admin,
      logoutRoute: payload.config.admin.routes.logout,
      loginRoute: payload.config.admin.routes.login,
    },
    { adminSignIn: site.modules.accounts?.adminSignIn === true },
  )
  if (exit.kind === 'admin-sign-in')
    return (
      <div className="unauthorized">
        <div className="form-header">
          <h1>{messages.visitorTitle}</h1>
          <p>{messages.visitorText}</p>
        </div>
        <AdminSignInButton
          signOut={exit.signOut}
          href={exit.href}
          label={messages.adminSignIn}
          failed={messages.adminSignInFailed}
        />
        <Button buttonStyle="secondary" el="link" size="large" to="/">
          {messages.backToSite}
        </Button>
      </div>
    )
  return (
    <div className="unauthorized">
      <div className="form-header">
        <h1>
          {i18n.t(
            user && !permissions.canAccessAdmin ? 'error:unauthorizedAdmin' : 'error:unauthorized',
          )}
        </h1>
        <p>{i18n.t('error:notAllowedToAccessPage')}</p>
      </div>
      <Button className="unauthorized__button" el="link" size="large" to={exit.href}>
        {exit.kind === 'logout' ? i18n.t('authentication:logOut') : messages.backToSite}
      </Button>
    </div>
  )
}
