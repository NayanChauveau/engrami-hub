import { APIError, type Access, type CollectionConfig, type FieldAccess } from 'payload'
import { adminOnly, isAdmin } from '@/core/payload/access'
import { INVITATION, inviteEndpoint } from '@/core/admin/invitations'
import { forgetCodeAttempts, resetTotpEndpoint } from '@/core/admin/totp-recovery'
import { closeMenuGroups } from '@/core/admin/nav-groups'

const MIN_PASSWORD_LENGTH = 12
/** Only through an invitation: the list then offers « Inviter » alone, not Payload's create form. */
const createByInvitation: Access = ({ req }) => isAdmin(req) && req.context[INVITATION] === true
/** Another administrator's account: one does not unlock, or change the role of, one's own. */
const idKey = (value: unknown) =>
  typeof value === 'number' || typeof value === 'string' ? String(value) : undefined
const isOwnAccount = (req: { user?: { id?: unknown } | null }, id: unknown) =>
  idKey(id) !== undefined && idKey(id) === idKey(req.user?.id)
const notOwnAccount: Access = ({ req, id }) => isAdmin(req) && !isOwnAccount(req, id)
// Payload hands field access the document (doc, data) and not always its id.
const roleOfOthers: FieldAccess = ({ req, id, doc, data }) =>
  !isOwnAccount(
    req,
    id ?? (doc as { id?: unknown } | undefined)?.id ?? (data as { id?: unknown } | undefined)?.id,
  )

const tooShort = (password: unknown) =>
  typeof password === 'string' && password.length < MIN_PASSWORD_LENGTH

export const Users: CollectionConfig = {
  slug: 'users',
  labels: { singular: 'Administrateur', plural: 'Administrateurs' },
  auth: {
    cookies: { secure: process.env.NODE_ENV === 'production', sameSite: 'Lax' },
    maxLoginAttempts: 5,
    lockTime: 600_000,
  },
  admin: {
    group: 'Comptes',
    useAsTitle: 'email',
    // Without a choice, Payload's list shows the id alone.
    defaultColumns: ['name', 'email', 'updatedAt'],
    components: {
      beforeListTable: ['/core/admin/components/InviteAdministrator#InviteAdministrator'],
    },
  },
  access: {
    admin: ({ req }) => isAdmin(req),
    read: adminOnly,
    create: createByInvitation,
    update: adminOnly,
    delete: adminOnly,
    // Payload's default is any signed-in user; payload-totp also requires a verified session.
    unlock: notOwnAccount,
  },
  // Invitations (src/core/admin/invitations.ts) and the TOTP reset by another administrator.
  endpoints: [inviteEndpoint, resetTotpEndpoint],
  hooks: {
    // The site's closed menu groups (« Technique »), written at sign-in: core/admin/nav-groups.ts.
    afterLogin: [closeMenuGroups],
    // Their row of TOTP code attempts goes with them (CPT-037).
    afterDelete: [forgetCodeAttempts],
    beforeOperation: [
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Only the 'read' member of Payload's operation union is deprecated.
      ({ args, operation }) => {
        // Reset-password (forgotten password, invitation link) skips beforeChange: same rule here.
        if (operation !== 'resetPassword') return
        const data: unknown = 'data' in args ? args.data : undefined
        if (
          typeof data === 'object' &&
          data !== null &&
          'password' in data &&
          tooShort(data.password)
        )
          throw new APIError('Le mot de passe doit contenir au moins 12 caractères.', 400)
      },
    ],
    beforeChange: [
      ({ data }) => {
        // Payload allows first-register only while the users collection is empty.
        // Regular user creation still requires an authenticated administrator.
        if (tooShort(data['password'])) {
          throw new APIError('Le mot de passe doit contenir au moins 12 caractères.', 400)
        }
        return data
      },
    ],
  },
  fields: [
    { name: 'name', label: 'Nom', type: 'text', required: true },
    {
      name: 'role',
      label: 'Rôle',
      type: 'select',
      required: true,
      defaultValue: 'admin',
      options: [{ label: 'Administrateur', value: 'admin' }],
      access: { update: roleOfOthers },
    },
    {
      name: 'totpReset',
      type: 'ui',
      admin: {
        components: { Field: '/core/admin/components/ResetTotpButton#ResetTotpButton' },
        disableListColumn: true,
      },
    },
  ],
}
