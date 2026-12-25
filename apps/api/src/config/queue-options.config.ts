import type { DefaultJobOptions } from 'bullmq';

/**
 * The options every email job is queued with. BullMQ's own defaults try a job
 * once and keep it for good, so one refused connection would lose a password
 * reset, and every address and tokenized link sent would stay in Redis.
 *
 * Five attempts, 10 s apart and doubling, span about two and a half minutes,
 * well inside a reset link's lifetime. A sent job is kept an hour, which still
 * covers the outbox relay adding the same job id twice; a failed one a week,
 * to be looked into.
 *
 * It lives here because the queue has two producers that share no module: the
 * one `QueueModule` registers and Better Auth's (`email-queue.util.ts`).
 */
export const EMAIL_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { age: 60 * 60, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const satisfies DefaultJobOptions;
