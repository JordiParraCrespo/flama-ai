import { None, Some } from 'oxide.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationRepositoryPort } from '../../../database/invitation.repository.port';
import type { MemberRepositoryPort } from '../../../database/member.repository.port';
import type { Invitation } from '../../../domain/invitation.types';
import { ListOrganizationInvitationsQuery } from '../list-organization-invitations.query';
import { ListOrganizationInvitationsQueryHandler } from '../list-organization-invitations.query-handler';

/** Who may read an organization's pending invitations; the read itself is `test/`'s. */
describe('ListOrganizationInvitationsQueryHandler', () => {
  const pending = [{ id: 'inv1', status: 'pending' } as Invitation];
  const members: Pick<MemberRepositoryPort, 'findMembership'> = { findMembership: vi.fn() };
  const invitations: Pick<InvitationRepositoryPort, 'findPending'> = { findPending: vi.fn() };
  const handler = new ListOrganizationInvitationsQueryHandler(
    members as MemberRepositoryPort,
    invitations as InvitationRepositoryPort,
  );
  const query = new ListOrganizationInvitationsQuery({ organizationId: 'org1', userId: 'u1' });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invitations.findPending).mockResolvedValue(pending);
  });

  it('answers a member with the invitations still pending there', async () => {
    vi.mocked(members.findMembership).mockResolvedValue(Some({} as never));

    await expect(handler.execute(query)).resolves.toEqual(pending);
    expect(members.findMembership).toHaveBeenCalledWith('org1', 'u1');
    expect(invitations.findPending).toHaveBeenCalledWith('org1');
  });

  it('refuses a caller who is not a member with ORG_003 and reads nothing', async () => {
    vi.mocked(members.findMembership).mockResolvedValue(None);

    await expect(handler.execute(query)).rejects.toMatchObject({ code: 'ORG_003' });
    expect(invitations.findPending).not.toHaveBeenCalled();
  });
});
