import { Not } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipEndedDomainEvent } from '../../domain/events/membership-ended.domain-event';
import { OrganizationAccessRepository } from '../organization-access.repository';

describe('OrganizationAccessRepository', () => {
  const manager = {
    delete: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
  };
  const dataSource = {
    transaction: vi.fn(async (work: (m: typeof manager) => Promise<void>) => work(manager)),
  };
  const userRoles = { setRolesForUser: vi.fn() };
  const outbox = { stageEvents: vi.fn(), wake: vi.fn() };
  let repository: OrganizationAccessRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    manager.findOne.mockResolvedValue(null);
    repository = new OrganizationAccessRepository(
      dataSource as never,
      userRoles as never,
      outbox as never,
    );
  });

  it('takes the roles, grants and session selection in one transaction', async () => {
    await repository.revokeFor('u1', 'org1');

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    // The roles adapter joins this transaction itself; nothing ORM crosses its port.
    expect(userRoles.setRolesForUser).toHaveBeenCalledWith('u1', [], 'org1');
    expect(manager.delete).toHaveBeenCalledWith(expect.anything(), {
      organizationId: 'org1',
      principalType: 'user',
      principalId: 'u1',
    });
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 'u1', activeOrganizationId: 'org1' },
      { activeOrganizationId: null, activeTeamId: null },
    );
  });

  it('moves a session to the organization joined first, never the one being left', async () => {
    manager.findOne.mockResolvedValue({ organizationId: 'org2' });

    await repository.revokeFor('u1', 'org1');

    expect(manager.findOne).toHaveBeenCalledWith(expect.anything(), {
      // Excluded by id, not by trusting Better Auth's delete to have landed.
      where: { userId: 'u1', organizationId: Not('org1') },
      order: { createdAt: 'ASC' },
    });
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { userId: 'u1', activeOrganizationId: 'org1' },
      { activeOrganizationId: 'org2', activeTeamId: null },
    );
  });

  // Staged on the revocation's own manager: a listener hears of every ended
  // membership, and of none that rolled back.
  it('stages the ended membership on the outbox, in the same transaction', async () => {
    await repository.revokeFor('u1', 'org1');

    expect(outbox.stageEvents).toHaveBeenCalledWith(manager, [
      expect.objectContaining({ aggregateId: 'org1', userId: 'u1' }),
    ]);
    expect(outbox.stageEvents.mock.calls[0][1][0]).toBeInstanceOf(MembershipEndedDomainEvent);
    expect(outbox.wake).toHaveBeenCalledOnce();
  });

  it('writes nothing past the step that failed, so the transaction rolls back whole', async () => {
    manager.delete.mockRejectedValueOnce(new Error('grants table locked'));

    await expect(repository.revokeFor('u1', 'org1')).rejects.toThrow('grants table locked');
    expect(manager.update).not.toHaveBeenCalled();
    expect(outbox.stageEvents).not.toHaveBeenCalled();
    expect(outbox.wake).not.toHaveBeenCalled();
  });
});
