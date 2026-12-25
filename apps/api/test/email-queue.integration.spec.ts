import { QUEUE_NAMES } from '@flama/shared';
import { getQueueToken } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { type BootedApp, bootApp } from './booted-app';

/**
 * What the two producers of the email queue, the one Nest injects and Better
 * Auth's, leave behind when an email fails: on the booted application and a
 * real Redis, because the options are read by the worker from the job itself.
 */
describe('The email queue (integration)', () => {
  let booted: BootedApp;
  let injected: Queue;

  beforeAll(async () => {
    booted = await bootApp();
    injected = booted.app.get<Queue>(getQueueToken(QUEUE_NAMES.EMAIL));
  }, 180000);

  afterAll(async () => {
    await booted?.stop();
  });

  /** The job once the worker has tried it, whatever came of it. */
  async function tried(job: Job): Promise<Job> {
    for (;;) {
      const current = await injected.getJob(job.id as string);
      if (!current) throw new Error('The job was removed');
      if (current.attemptsMade > 0 && !(await current.isActive())) return current;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it.each(['injected', 'better-auth'])(
    'keeps an email the worker could not send for another attempt (%s)',
    async (producer) => {
      const { emailQueue } = await import('../src/auth/infrastructure/email-queue.util');
      const queue = producer === 'injected' ? injected : emailQueue;

      const job = await tried(await queue.add('receipt', { to: 'ana@example.com' }));

      expect(job.failedReason).toBe('Unknown email job: receipt');
      expect(await job.getState()).toBe('delayed');
    },
  );
});
