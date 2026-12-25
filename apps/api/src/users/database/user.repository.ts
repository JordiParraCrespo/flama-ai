import { likeContains } from '@flama/backend-core';
import { OutboxService, Paginated, type PaginatedQueryParams } from '@flama/backend-ddd';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { None, type Option, Some } from 'oxide.ts';
import { DataSource, type FindOptionsWhere, ILike, type Repository } from 'typeorm';
import type { UserEntity } from '../domain/user.entity';
import { UserMapper } from '../user.mapper';
import { UserOrmEntity } from './user.orm-entity';
import type { FindUsersParams, UserRepositoryPort } from './user.repository.port';

/**
 * TypeORM-backed adapter for the user aggregate. Translates between the domain
 * `UserEntity` and the `UserOrmEntity` persistence model via `UserMapper`, and
 * stages any domain events the aggregate collected on the transactional
 * outbox, atomically with the write that raised them.
 */
@Injectable()
export class UserRepository implements UserRepositoryPort {
  constructor(
    @InjectRepository(UserOrmEntity)
    private readonly repository: Repository<UserOrmEntity>,
    private readonly dataSource: DataSource,
    private readonly mapper: UserMapper,
    private readonly outbox: OutboxService,
  ) {}

  async insert(entity: UserEntity | UserEntity[]): Promise<void> {
    const entities = Array.isArray(entity) ? entity : [entity];
    const records = entities.map((e) => this.mapper.toPersistence(e));
    await this.outbox.writeWithEvents(entities, (manager) =>
      manager.getRepository(UserOrmEntity).insert(records),
    );
  }

  async edit(id: string, change: (user: UserEntity) => void): Promise<Option<UserEntity>> {
    const user = await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(UserOrmEntity);
      // Not `FOR UPDATE`: rows that reference the account may still be inserted.
      const record = await repository.findOne({
        where: { id },
        lock: { mode: 'for_no_key_update' },
      });
      if (!record) return null;
      const account = this.mapper.toDomain(record);
      change(account);
      // `save` writes the columns that differ from the locked row, and no others.
      await repository.save(this.mapper.toPersistence(account));
      await this.outbox.stageEvents(manager, account.domainEvents);
      return account;
    });
    if (!user) return None;
    await this.deliverEventsOf(user);
    return Some(user);
  }

  async findOneById(id: string): Promise<Option<UserEntity>> {
    const record = await this.repository.findOneBy({ id });
    return record ? Some(this.mapper.toDomain(record)) : None;
  }

  async findOneByEmail(email: string): Promise<Option<UserEntity>> {
    const record = await this.repository.findOneBy({ email });
    return record ? Some(this.mapper.toDomain(record)) : None;
  }

  async findAll(): Promise<UserEntity[]> {
    const records = await this.repository.find();
    return records.map((record) => this.mapper.toDomain(record));
  }

  async findAllPaginated(params: PaginatedQueryParams): Promise<Paginated<UserEntity>> {
    const [records, count] = await this.repository.findAndCount({
      skip: params.offset,
      take: params.limit,
      order: { createdAt: params.orderBy.param === 'asc' ? 'ASC' : 'DESC' },
    });
    return new Paginated({
      count,
      limit: params.limit,
      page: params.page,
      data: records.map((record) => this.mapper.toDomain(record)),
    });
  }

  async findUsers(params: FindUsersParams): Promise<Paginated<UserEntity>> {
    const { page, limit, role, search } = params;
    const skip = (page - 1) * limit;

    const baseWhere: FindOptionsWhere<UserOrmEntity> = {};
    if (role) baseWhere.role = role;

    // Search matches name or email, as an OR across the columns, with the
    // term's `%` and `_` matched literally.
    const needle = search ? ILike(likeContains(search)) : undefined;
    const where: FindOptionsWhere<UserOrmEntity>[] | FindOptionsWhere<UserOrmEntity> = needle
      ? [
          { ...baseWhere, firstName: needle },
          { ...baseWhere, lastName: needle },
          { ...baseWhere, email: needle },
        ]
      : baseWhere;

    const [records, count] = await this.repository.findAndCount({
      where,
      skip,
      take: limit,
      // The id breaks ties on createdAt: without it, users created in the same
      // instant can repeat on one page and be missing from another.
      order: { createdAt: 'DESC', id: 'DESC' },
    });

    return new Paginated({
      count,
      limit,
      page,
      data: records.map((record) => this.mapper.toDomain(record)),
    });
  }

  /**
   * Deletes the row and answers whether this call removed it. The events are
   * staged only then: a deletion that lost to another one owes none.
   */
  async delete(entity: UserEntity): Promise<boolean> {
    const deleted = await this.dataSource.transaction(async (manager) => {
      const { affected } = await manager.getRepository(UserOrmEntity).delete({ id: entity.id });
      if (!affected) return false;
      await this.outbox.stageEvents(manager, entity.domainEvents);
      return true;
    });
    if (deleted) await this.deliverEventsOf(entity);
    return deleted;
  }

  transaction<T>(handler: () => Promise<T>): Promise<T> {
    return this.dataSource.transaction(() => handler());
  }

  /** After the commit that staged them: the outbox has the events now, so wake its relay. */
  private async deliverEventsOf(entity: UserEntity): Promise<void> {
    if (entity.domainEvents.length === 0) return;
    entity.clearEvents();
    await this.outbox.wake();
  }
}
