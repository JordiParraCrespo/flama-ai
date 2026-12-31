import { AppError } from '@flama/backend-core';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mayChangeAccount } from '../../auth/domain/superadmin-protection.policy';
import type { UserRepositoryPort } from '../database/user.repository.port';
import { UserErrors } from '../domain/user.errors';
import { USER_REPOSITORY } from '../user.di-tokens';
import type { AccountChangePort } from './account-change.port';

/** Better Auth's own admin routes ask the same rule in `protectSuperadmins`. */
@Injectable()
export class AccountChangePolicy implements AccountChangePort {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepositoryPort,
    private readonly config: ConfigService,
  ) {}

  async assertMayChange(actorId: string | null, targetId: string): Promise<void> {
    if (actorId === null) return;
    // The rows, not the session: a role taken away counts at once.
    const [actor, target] = await Promise.all([
      this.users.findOneById(actorId),
      this.users.findOneById(targetId),
    ]);
    // An account that is not there is the command's to answer.
    if (target.isNone()) return;
    const caller = actor.isSome() ? actor.unwrap() : { id: actorId };
    if (!mayChangeAccount(caller, target.unwrap(), this.superadminIds)) {
      throw new AppError(UserErrors.SUPERADMIN_PROTECTED);
    }
  }

  private get superadminIds(): string[] {
    return this.config.getOrThrow<string[]>('admin.superadminIds');
  }
}
