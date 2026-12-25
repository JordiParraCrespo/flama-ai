import { AppError } from '@flama/backend-core';
import { Inject } from '@nestjs/common';
import { type IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import type { InvitationRepositoryPort } from '../../database/invitation.repository.port';
import type { MemberRepositoryPort } from '../../database/member.repository.port';
import type { Invitation } from '../../domain/invitation.types';
import { OrganizationErrors } from '../../domain/organization.errors';
import { INVITATION_REPOSITORY, MEMBER_REPOSITORY } from '../../organizations.di-tokens';
import { ListOrganizationInvitationsQuery } from './list-organization-invitations.query';

/**
 * An organization's pending invitations, for one of its members.
 *
 * Read from the table: Better Auth's own list stops at 100 invitations of any
 * status, so enough answered ones would hide those still pending.
 */
@QueryHandler(ListOrganizationInvitationsQuery)
export class ListOrganizationInvitationsQueryHandler
  implements IQueryHandler<ListOrganizationInvitationsQuery, Invitation[]>
{
  constructor(
    @Inject(MEMBER_REPOSITORY)
    private readonly members: MemberRepositoryPort,
    @Inject(INVITATION_REPOSITORY)
    private readonly invitations: InvitationRepositoryPort,
  ) {}

  async execute({
    organizationId,
    userId,
  }: ListOrganizationInvitationsQuery): Promise<Invitation[]> {
    const membership = await this.members.findMembership(organizationId, userId);
    if (membership.isNone()) throw new AppError(OrganizationErrors.NOT_A_MEMBER);
    return this.invitations.findPending(organizationId);
  }
}
