import type { IncomingHttpHeaders } from 'node:http';
import type { AggregateID } from '@flama/backend-ddd';
import { Inject } from '@nestjs/common';
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import {
  MembershipAccessPolicy,
  type RosterEntry,
} from '../../application/membership-access.policy';
import type { InvitationRepositoryPort } from '../../database/invitation.repository.port';
import type { MemberRepositoryPort } from '../../database/member.repository.port';
import type { Invitation } from '../../domain/invitation.types';
import type { InvitationAuthPort } from '../../infrastructure/invitation-auth.port';
import type { OrganizationAuthPort } from '../../infrastructure/organization-auth.port';
import {
  INVITATION_AUTH,
  INVITATION_REPOSITORY,
  MEMBER_REPOSITORY,
  ORGANIZATION_AUTH,
} from '../../organizations.di-tokens';
import { AcceptInvitationCommand } from './accept-invitation.command';

/**
 * Accepts an invitation the caller was sent, with the application role its
 * organization role stands for — scoped to the organization, so an org admin
 * never becomes a platform-wide one — or not at all: a membership whose role
 * cannot be granted is left again, and the invitation is pending again for a
 * retry. Answers the invitation's id.
 *
 * Accepting twice is safe. A retry whose first attempt Better Auth committed
 * (the response was lost, or a later client request failed) finds the
 * invitation accepted and the caller a member, and finishes the job instead of
 * failing on an invitation that is no longer pending. The replay grants the
 * role the member holds on the roster now, never the one the invitation
 * carried: an admin demoted since would otherwise get `owner` back by
 * accepting their old invitation again.
 */
@CommandHandler(AcceptInvitationCommand)
export class AcceptInvitationCommandHandler
  implements ICommandHandler<AcceptInvitationCommand, AggregateID>
{
  constructor(
    @Inject(INVITATION_AUTH)
    private readonly invitationAuth: InvitationAuthPort,
    @Inject(ORGANIZATION_AUTH)
    private readonly organizations: OrganizationAuthPort,
    @Inject(INVITATION_REPOSITORY)
    private readonly invitations: InvitationRepositoryPort,
    @Inject(MEMBER_REPOSITORY)
    private readonly members: MemberRepositoryPort,
    private readonly membershipAccess: MembershipAccessPolicy,
  ) {}

  async execute({ headers, invitationId }: AcceptInvitationCommand): Promise<AggregateID> {
    const replayed = await this.acceptedByCaller(headers, invitationId);
    if (replayed) {
      await this.organizations.setActive(headers, replayed.membership.organizationId);
      // The membership predates this request, so there is nothing to undo.
      await this.membershipAccess.grant(replayed.membership);
      return replayed.invitationId;
    }

    const { invitation } = await this.membershipAccess.admit(
      async () => {
        const accepted = await this.invitationAuth.accept(headers, invitationId);
        return {
          ...rosterEntry(accepted.userId, accepted.invitation),
          invitation: accepted.invitation,
        };
      },
      // Reopen, then leave: Better Auth accepts a pending invitation only, and
      // a retry must find something to accept. Every step that can fail leaves
      // a state a retry repairs — the invitation accepted with its membership
      // still there, which the replay above grants — and never an accepted
      // invitation with no membership, which nothing could take back.
      async (entry) => {
        await this.invitations.reopen(entry.invitation.id);
        try {
          await this.organizations.leave(headers, entry.organizationId);
        } catch (error) {
          await this.invitations.markAccepted(entry.invitation.id);
          throw error;
        }
      },
    );
    return invitation.id;
  }

  /**
   * The invitation's id and the caller's membership as the roster has it now,
   * when the invitation is already accepted and the caller is who accepted it.
   * Recipient email plus the created membership prove the caller is replaying
   * their own acceptance, not claiming someone else's.
   */
  private async acceptedByCaller(
    headers: IncomingHttpHeaders,
    invitationId: string,
  ): Promise<{ invitationId: string; membership: RosterEntry } | null> {
    const found = await this.invitations.findOneById(invitationId);
    if (found.isNone()) return null;
    const invitation = found.unwrap();
    if (invitation.status !== 'accepted') return null;

    const session = await this.organizations.session(headers);
    if (!session || invitation.email.toLowerCase() !== session.email.toLowerCase()) return null;

    const membership = await this.members.findMembership(invitation.organizationId, session.userId);
    if (membership.isNone()) return null;

    const { role } = membership.unwrap();
    return {
      invitationId: invitation.id,
      membership: { userId: session.userId, organizationId: invitation.organizationId, role },
    };
  }
}

function rosterEntry(userId: string, invitation: Invitation): RosterEntry {
  return { userId, organizationId: invitation.organizationId, role: invitation.role ?? 'member' };
}
