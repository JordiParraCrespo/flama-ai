import type { Paginated, RepositoryPort } from '@flama/backend-ddd';
import type { Option } from 'oxide.ts';
import type { RoleEntity } from '../domain/role.entity';

export interface FindRolesParams {
  page: number;
  limit: number;
  search?: string;
  organizationId?: string | null;
}

/**
 * Port for persisting and querying the role aggregate. Implemented by the
 * TypeORM adapter in `role.repository.ts`.
 *
 * No `save`: a role's description and its permissions are edited apart, so a
 * copy loaded earlier may not be written back over it. An edit is `edit`.
 */
export interface RoleRepositoryPort extends Omit<RepositoryPort<RoleEntity>, 'save'> {
  /**
   * Applies `change` to the role as it is now, holding its row until the result
   * is committed. What `change` reads is current, so a rule about the
   * permissions is judged on those it replaces; when it throws, nothing is
   * written. `None` when there is no such role. It reads by id alone: the caller
   * has already looked the role up in its scope and asked who may modify it.
   */
  edit(id: string, change: (role: RoleEntity) => void): Promise<Option<RoleEntity>>;
  findOneById(id: string, organizationId?: string | null): Promise<Option<RoleEntity>>;
  findOneByName(name: string, organizationId?: string | null): Promise<Option<RoleEntity>>;
  findByIds(ids: string[], organizationId?: string | null): Promise<RoleEntity[]>;
  findRoles(params: FindRolesParams): Promise<Paginated<RoleEntity>>;
}
