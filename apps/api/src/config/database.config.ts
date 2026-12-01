import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { parseEnv } from './env';

/** The password `.env.example` and the dev compose ship, and the one a blank falls back to. */
const DEVELOPMENT_PASSWORD = 'flama';

const schema = z
  .object({
    // Read here only to refuse the development password in production; the
    // `app` section validates it.
    nodeEnv: z.string().optional(),
    host: z.string().default('localhost'),
    port: z.coerce.number().default(5432),
    username: z.string().default('flama'),
    password: z.string().default(DEVELOPMENT_PASSWORD),
    database: z.string().default('flama'),
    // Off by default: query logging buries every other line under a wall of
    // SELECTs. Even when enabled, bound parameters are never logged — see
    // `TypeOrmQueryLogger`.
    logQueries: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .superRefine((config, context) => {
    // Production must not boot on a password printed in the repository.
    if (config.nodeEnv !== 'production') return;
    if (config.password === DEVELOPMENT_PASSWORD) {
      context.addIssue({
        code: 'custom',
        path: ['password'],
        message:
          'must be set to a password of its own in production, not the development default (openssl rand -base64 24)',
      });
    }
  });

export const databaseConfig = registerAs('database', () =>
  parseEnv('database', schema, {
    nodeEnv: 'NODE_ENV',
    host: 'DB_HOST',
    port: 'DB_PORT',
    username: 'DB_USERNAME',
    password: 'DB_PASSWORD',
    database: 'DB_DATABASE',
    logQueries: 'DB_LOG_QUERIES',
  }),
);
