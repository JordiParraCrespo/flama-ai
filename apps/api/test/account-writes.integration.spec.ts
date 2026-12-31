import { randomUUID } from 'node:crypto';
import { OutboxService } from '@flama/backend-ddd';
import type { DataSource } from 'typeorm';
import { DeleteAvatarCommand } from '../src/profile/commands/delete-avatar/delete-avatar.command';
import { DeleteAvatarCommandHandler } from '../src/profile/commands/delete-avatar/delete-avatar.command-handler';
import { UpdateProfileCommand } from '../src/profile/commands/update-profile/update-profile.command';
import { UpdateProfileCommandHandler } from '../src/profile/commands/update-profile/update-profile.command-handler';
import { UpdateUserSettingsCommand } from '../src/profile/commands/update-user-settings/update-user-settings.command';
import { UpdateUserSettingsCommandHandler } from '../src/profile/commands/update-user-settings/update-user-settings.command-handler';
import { UploadAvatarCommand } from '../src/profile/commands/upload-avatar/upload-avatar.command';
import { UploadAvatarCommandHandler } from '../src/profile/commands/upload-avatar/upload-avatar.command-handler';
import { UserSettingsOrmEntity } from '../src/profile/database/user-settings.orm-entity';
import { UserSettingsRepository } from '../src/profile/database/user-settings.repository';
import type { AvatarStoragePort } from '../src/profile/infrastructure/avatar-storage.port';
import { ProfileMapper } from '../src/profile/profile.mapper';
import type { AccountChangePort } from '../src/users/application/account-change.port';
import { DeleteUserCommand } from '../src/users/commands/delete-user/delete-user.command';
import { DeleteUserCommandHandler } from '../src/users/commands/delete-user/delete-user.command-handler';
import { UpdateUserCommand } from '../src/users/commands/update-user/update-user.command';
import { UpdateUserCommandHandler } from '../src/users/commands/update-user/update-user.command-handler';
import { UserOrmEntity } from '../src/users/database/user.orm-entity';
import { UserRepository } from '../src/users/database/user.repository';
import { UserMapper } from '../src/users/user.mapper';
import { InterleavedWrites } from './interleaved-writes';

/**
 * An account's row has several writers: Better Auth (email, verification,
 * bans, role), an admin, and the person. Every command that edits it runs here
 * on the real repository and Postgres, with another write landing between its
 * read and its write. A command that wrote its whole copy back would undo that
 * other write: a demoted admin promoted again, or a deactivated account
 * reactivated, by someone changing a phone number.
 */
describe('Writes to an account (integration)', () => {
  const READ = /FROM "user"/;

  let writes: InterleavedWrites;
  let userId: string;
  let removed: (string | null)[];
  let uploads: number;

  beforeAll(async () => {
    writes = await InterleavedWrites.open([UserOrmEntity, UserSettingsOrmEntity]);
  }, 180000);

  afterAll(async () => {
    await writes?.close();
  });

  beforeEach(async () => {
    removed = [];
    uploads = 0;
    userId = randomUUID();
    await writes.rival.query(
      `INSERT INTO "user" ("id", "name", "email", "firstName", "lastName", "phone", "image",
                           "role", "isActive", "emailVerified")
       VALUES ($1, 'Ada Lovelace', $2, 'Ada', 'Lovelace', '+34 600', 'avatars/old.png',
               'admin', true, false)`,
      [userId, `${userId}@example.com`],
    );
  });

  /** Each command over repositories on `db`: the subject's connections, or the rival's. */
  function commandsOn(db: DataSource) {
    const outbox = new OutboxService(db);
    const users = new UserRepository(db.getRepository(UserOrmEntity), db, new UserMapper(), outbox);
    // Who may write is `superadmin-protection.integration.spec.ts`; no command here names an actor.
    const accountChange: AccountChangePort = { assertMayChange: async () => {} };
    const settings = new UserSettingsRepository(
      db.getRepository(UserSettingsOrmEntity),
      db,
      new ProfileMapper(),
      outbox,
    );
    const avatars: AvatarStoragePort = {
      store: async () => `avatars/new-${++uploads}.png`,
      remove: async (key) => {
        removed.push(key);
      },
      resolveUrl: async (stored) => stored,
    };
    return {
      updateUser: (props: { firstName?: string; lastName?: string; isActive?: boolean }) =>
        new UpdateUserCommandHandler(users, accountChange).execute(
          new UpdateUserCommand({ actorId: null, userId, ...props }),
        ),
      updateProfile: (props: { firstName?: string; phone?: string | null }) =>
        new UpdateProfileCommandHandler(users).execute(
          new UpdateProfileCommand({ userId, ...props }),
        ),
      uploadAvatar: () =>
        new UploadAvatarCommandHandler(users, avatars).execute(
          new UploadAvatarCommand({
            userId,
            buffer: Buffer.from('png'),
            mimeType: 'image/png',
            size: 3,
          }),
        ),
      deleteAvatar: () =>
        new DeleteAvatarCommandHandler(users, avatars).execute(new DeleteAvatarCommand({ userId })),
      deleteAccount: () =>
        new DeleteUserCommandHandler(users, accountChange).execute(
          new DeleteUserCommand({ actorId: null, userId }),
        ),
      saveSettings: (theme: 'dark') =>
        new UpdateUserSettingsCommandHandler(settings).execute(
          new UpdateUserSettingsCommand({
            userId,
            theme,
            locale: 'es',
            density: 'compact',
            weeklyDigest: false,
            productUpdates: true,
          }),
        ),
    };
  }

  const subject = () => commandsOn(writes.subject);
  const rival = () => commandsOn(writes.rival);

  const row = async (): Promise<Record<string, unknown> | undefined> =>
    (await writes.rival.query(`SELECT * FROM "user" WHERE "id" = $1`, [userId]))[0];

  const events = async (): Promise<string[]> =>
    (
      await writes.rival.query(
        `SELECT "eventName" FROM "outbox_message" WHERE "aggregateId" = $1`,
        [userId],
      )
    ).map((event: { eventName: string }) => event.eventName);

  const moderated = () => ({
    role: 'user',
    isActive: false,
    email: `moved-${userId}@example.com`,
    emailVerified: true,
  });

  /** What Better Auth and an admin write: columns no command here may put back. */
  const moderate = () =>
    writes.rival.getRepository(UserOrmEntity).update({ id: userId }, moderated());

  describe('keep a role, deactivation, email and verification written meanwhile', () => {
    it.each([
      ['a profile edit', () => subject().updateProfile({ phone: null }), { phone: null }],
      ['an avatar upload', () => subject().uploadAvatar(), { image: 'avatars/new-1.png' }],
      ['an avatar removal', () => subject().deleteAvatar(), { image: null }],
      [
        'an admin’s rename',
        () => subject().updateUser({ firstName: 'Augusta' }),
        { firstName: 'Augusta', name: 'Augusta Lovelace' },
      ],
    ] as const)('%s', async (_name, edit, changed) => {
      await writes.during(edit, { after: READ, write: moderate });

      expect(await row()).toMatchObject({ ...moderated(), ...changed });
    });
  });

  it('keeps two people’s edits of different fields, and the display name made of both', async () => {
    await writes.during(() => subject().updateProfile({ firstName: 'Augusta', phone: '+34 700' }), {
      after: READ,
      write: () => rival().updateUser({ lastName: 'King' }),
    });

    expect(await row()).toMatchObject({
      firstName: 'Augusta',
      lastName: 'King',
      name: 'Augusta King',
      phone: '+34 700',
    });
  });

  it('retires every avatar two uploads replace, and never the one the row ends on', async () => {
    await writes.during(() => subject().uploadAvatar(), {
      after: READ,
      skip: 1,
      write: () => rival().uploadAvatar(),
    });

    const image = (await row())?.image;
    const stored = ['avatars/old.png', 'avatars/new-1.png', 'avatars/new-2.png'];
    expect([...removed].sort()).toEqual(stored.filter((key) => key !== image).sort());
  });

  it('does not bring back an account deleted meanwhile', async () => {
    await writes.during(() => subject().updateProfile({ firstName: 'Augusta' }), {
      after: READ,
      write: () => writes.rival.query(`DELETE FROM "user" WHERE "id" = $1`, [userId]),
    });

    expect(await row()).toBeUndefined();
  });

  it('answers PROFILE_001 when the account is deleted while its avatar uploads', async () => {
    const upload = writes.during(() => subject().uploadAvatar(), {
      after: READ,
      write: () => writes.rival.query(`DELETE FROM "user" WHERE "id" = $1`, [userId]),
    });

    await expect(upload).rejects.toMatchObject({ code: 'PROFILE_001' });
    expect(await row()).toBeUndefined();
  });

  it.each([
    ['has finished', READ],
    ['waits for the first to commit', /^DELETE FROM "user"/],
  ])('announces a deletion once when a second one %s', async (_when, after) => {
    await writes.during(() => subject().deleteAccount(), {
      after,
      write: () => rival().deleteAccount(),
    });

    expect(await row()).toBeUndefined();
    expect(await events()).toEqual(['UserDeletedDomainEvent']);
  });

  it('keeps one settings row, the last one saved, when two first saves meet', async () => {
    let save: Promise<unknown> | undefined;
    await writes.rival.transaction(async (first) => {
      await first.query(`INSERT INTO "user_settings" ("userId", "theme") VALUES ($1, 'light')`, [
        userId,
      ]);
      // It cannot see the uncommitted row, so it is a first save too, and waits on its key.
      save = subject().saveSettings('dark');
      save.catch(() => undefined);
      await writes.untilBlocked();
    });
    await save;

    const rows = await writes.rival.query(`SELECT * FROM "user_settings" WHERE "userId" = $1`, [
      userId,
    ]);
    expect(rows).toMatchObject([{ theme: 'dark', locale: 'es' }]);
  });
});
