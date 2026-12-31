import { describe, expect, it } from 'vitest';
import { UserEntity } from '../domain/user.entity';
import { Email } from '../domain/value-objects/email.value-object';
import { UserMapper } from '../user.mapper';

function makeUser(firstName: string, lastName: string): UserEntity {
  return UserEntity.create({
    id: 'user-uuid',
    props: {
      email: new Email({ value: 'adri@example.com' }),
      firstName,
      lastName,
      phone: null,
      jobTitle: null,
      avatarUrl: 'avatars/user-uuid.png',
      role: 'user',
      isActive: true,
      emailVerified: true,
      twoFactorEnabled: false,
      hasPassword: true,
    },
  });
}

describe('UserMapper.toDomain', () => {
  // What breaks this: a social sign-in under one word, whose row every read then refuses.
  it('reads an account that has no last name', () => {
    const mapper = new UserMapper();
    const record = mapper.toPersistence(makeUser('Cher', ''));
    record.createdAt = new Date('2030-01-01T00:00:00.000Z');
    record.updatedAt = record.createdAt;

    expect(mapper.toDomain(record).lastName).toBe('');
    expect(record.name).toBe('Cher');
  });
});

describe('UserEntity.updateProfile', () => {
  it('refuses an empty first name and takes an empty last one', () => {
    const user = makeUser('Ada', 'Lovelace');

    expect(() => user.updateProfile({ firstName: '' })).toThrow('firstName cannot be empty');
    user.updateProfile({ lastName: '' });
    expect([user.firstName, user.lastName]).toEqual(['Ada', '']);
  });
});

describe('UserMapper.toPersistence', () => {
  const mapper = new UserMapper();

  it('derives the Better Auth display name from the first and last name', () => {
    // Member lists and invitation emails read `user.name`; a profile update
    // that saved only firstName/lastName kept the old name on every one of them.
    const record = mapper.toPersistence(makeUser('Adrián', 'Rodrigo'));

    expect(record.name).toBe('Adrián Rodrigo');
  });

  it('trims surrounding whitespace out of the derived name', () => {
    expect(mapper.toPersistence(makeUser(' Adri ', ' Rodrigo ')).name).toBe('Adri   Rodrigo');
  });

  it('round-trips the avatar key through `image`', () => {
    expect(mapper.toPersistence(makeUser('A', 'B')).image).toBe('avatars/user-uuid.png');
  });
});
