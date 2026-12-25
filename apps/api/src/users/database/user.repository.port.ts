import type { Paginated, RepositoryPort } from '@flama/backend-ddd';
import type { Role } from '@flama/shared';
import type { Option } from 'oxide.ts';
import type { UserEntity } from '../domain/user.entity';

export interface FindUsersParams {
  page: number;
  limit: number;
  role?: Role;
  search?: string;
}

/**
 * Port for persisting and querying the user aggregate. Implemented by the
 * TypeORM adapter in `user.repository.ts`.
 *
 * It has no `save`: Better Auth, an admin and the person all write this row, so
 * a copy loaded earlier may not be written back over it. A change is an `edit`.
 */
export interface UserRepositoryPort extends Omit<RepositoryPort<UserEntity>, 'save'> {
  /**
   * Applies `change` to the account as it is now, holding its row until the
   * result and the events it raised are committed. What `change` reads is
   * current, and what it leaves alone stays as any other writer left it; when it
   * throws, nothing is written. `None` when there is no such account.
   */
  edit(id: string, change: (user: UserEntity) => void): Promise<Option<UserEntity>>;
  findOneByEmail(email: string): Promise<Option<UserEntity>>;
  findUsers(params: FindUsersParams): Promise<Paginated<UserEntity>>;
}
