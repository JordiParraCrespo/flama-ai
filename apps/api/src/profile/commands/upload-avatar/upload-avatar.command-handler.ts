import { AppError } from '@flama/backend-core';
import type { AggregateID } from '@flama/backend-ddd';
import { Inject } from '@nestjs/common';
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { UserRepositoryPort } from '../../../users/database/user.repository.port';
import { USER_REPOSITORY } from '../../../users/user.di-tokens';
import { ProfileErrors } from '../../domain/profile.errors';
import type { AvatarStoragePort } from '../../infrastructure/avatar-storage.port';
import { AVATAR_STORAGE } from '../../profile.di-tokens';
import { UploadAvatarCommand } from './upload-avatar.command';

/**
 * Stores a new avatar and points the user's profile at it.
 *
 * The new image is written under its own key, the profile is saved, and only
 * then is the old object retired. Every step of that order matters: the new
 * object never overwrites the live one, so a failed save leaves the user
 * looking at exactly the avatar they had; and the old object outlives the write
 * that stopped referencing it, so a failed save never strands the profile on a
 * deleted file. Cleanup itself is best-effort — an orphaned object costs
 * storage, a failed request costs the user their picture.
 */
@CommandHandler(UploadAvatarCommand)
export class UploadAvatarCommandHandler
  implements ICommandHandler<UploadAvatarCommand, AggregateID>
{
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly userRepository: UserRepositoryPort,
    @Inject(AVATAR_STORAGE)
    private readonly avatars: AvatarStoragePort,
  ) {}

  async execute(command: UploadAvatarCommand): Promise<AggregateID> {
    // Asked before anything is stored; the edit below reads the account again.
    const found = await this.userRepository.findOneById(command.userId);
    if (found.isNone()) throw new AppError(ProfileErrors.NOT_FOUND);

    const key = await this.avatars.store(
      command.userId,
      command.buffer,
      command.mimeType,
      command.size,
    );

    // Read under the edit's lock, so two uploads at once retire one image each.
    let previousKey = null as string | null;
    const edited = await this.userRepository.edit(command.userId, (user) => {
      previousKey = user.avatarUrl;
      user.updateProfile({ avatarUrl: key });
    });
    if (edited.isNone()) throw new AppError(ProfileErrors.NOT_FOUND);

    if (previousKey && previousKey !== key) {
      await this.avatars.remove(previousKey);
    }

    return edited.unwrap().id;
  }
}
