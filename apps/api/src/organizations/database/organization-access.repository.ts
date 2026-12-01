import { OutboxService } from '@flama/backend-ddd';
import { Inject, Injectable } from '@nestjs/common';
import { DataSource, Not } from 'typeorm';
import { Session } from '../../auth/database/session.orm-entity';
import { AccessGrantOrmEntity } from '../../authz/database/access-grant.orm-entity';
import { inTransaction } from '../../database/transaction-context';
import type { UserRoleRepositoryPort } from '../../roles/database/user-role.repository.port';
import { USER_ROLE_REPOSITORY } from '../../roles/roles.di-tokens';
import { MembershipEndedDomainEvent } from '../domain/events/membership-ended.domain-event';
import { MemberOrmEntity } from './member.orm-entity';
import type { OrganizationAccessRepositoryPort } from './organization-access.repository.port';

/**
 * One transaction for the three writes, so a failure part way leaves the
 * person exactly as they were rather than with no roles but a grant or a
 * session still reaching the organization. This repository opens it; the
 * roles go through `UserRoleRepositoryPort`, whose adapter joins it — `user_role`
 * stays the roles module's to write — and the grants and session selection are
 * written here, on the tables that hold them. `MembershipEndedDomainEvent` is
 * staged on the outbox in the same transaction, so a module that owes the end
 * of a membership something hears of it exactly when it commits, and never of
 * one that rolled back.
 */
@Injectable()
export class OrganizationAccessRepository implements OrganizationAccessRepositoryPort {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(USER_ROLE_REPOSITORY)
    private readonly userRoles: UserRoleRepositoryPort,
    private readonly outbox: OutboxService,
  ) {}

  async revokeFor(userId: string, organizationId: string): Promise<void> {
    await inTransaction(this.dataSource, async (manager) => {
      await this.userRoles.setRolesForUser(userId, [], organizationId);
      await manager.delete(AccessGrantOrmEntity, {
        organizationId,
        principalType: 'user',
        principalId: userId,
      });

      // An organization the person is still in, and so may still act in — never
      // the one they are leaving, whether or not its row is gone yet.
      const fallback = await manager.findOne(MemberOrmEntity, {
        where: { userId, organizationId: Not(organizationId) },
        order: { createdAt: 'ASC' },
      });
      await manager.update(
        Session,
        { userId, activeOrganizationId: organizationId },
        { activeOrganizationId: fallback?.organizationId ?? null, activeTeamId: null },
      );

      await this.outbox.stageEvents(manager, [
        new MembershipEndedDomainEvent({
          aggregateId: organizationId,
          userId,
          reason: 'A membership ended; what other modules keep for it there is owed its end',
        }),
      ]);
    });
    // Deliver now rather than at the relay's next poll; the row is durable
    // either way, and `wake` never fails the write that already committed.
    await this.outbox.wake();
  }
}
