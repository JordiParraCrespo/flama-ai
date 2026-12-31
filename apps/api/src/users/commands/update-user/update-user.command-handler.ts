import { AppError } from '@flama/backend-core';
import type { AggregateID } from '@flama/backend-ddd';
import { Inject } from '@nestjs/common';
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { AccountChangePort } from '../../application/account-change.port';
import type { UserRepositoryPort } from '../../database/user.repository.port';
import { UserErrors } from '../../domain/user.errors';
import { ACCOUNT_CHANGE, USER_REPOSITORY } from '../../user.di-tokens';
import { UpdateUserCommand } from './update-user.command';

/**
 * Command handler for updating a user's profile, through the aggregate's
 * domain method, on the account as it is now.
 */
@CommandHandler(UpdateUserCommand)
export class UpdateUserCommandHandler implements ICommandHandler<UpdateUserCommand, AggregateID> {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepository: UserRepositoryPort,
    @Inject(ACCOUNT_CHANGE)
    private readonly accountChange: AccountChangePort,
  ) {}

  async execute(command: UpdateUserCommand): Promise<AggregateID> {
    await this.accountChange.assertMayChange(command.actorId, command.userId);

    const edited = await this.userRepository.edit(command.userId, (user) =>
      user.updateProfile({
        firstName: command.firstName,
        lastName: command.lastName,
        isActive: command.isActive,
      }),
    );
    if (edited.isNone()) throw new AppError(UserErrors.NOT_FOUND);
    return edited.unwrap().id;
  }
}
