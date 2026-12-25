import { setTimeout as delay } from 'node:timers/promises';
import type { OutboxMessageRecord, OutboxService } from '@flama/backend-ddd';
import { QUEUE_NAMES } from '@flama/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { OutboxRelayService } from '../infrastructure/outbox-relay.adapter';

describe('OutboxRelayService on a stop', () => {
  // Regression: the relay stopped in the phase that closes the queues, so the
  // rows it held failed on a closed queue.
  it('delivers the batch it holds before anything it delivers to is closed', async () => {
    const steps: string[] = [];
    const queue = {
      add: vi.fn(async () => {
        await delay(20);
        steps.push('added');
      }),
    } as unknown as Queue;
    const claimed = [
      {
        id: 'row-1',
        channel: 'queue',
        topic: QUEUE_NAMES.EMAIL,
        eventName: 'welcome',
        payload: {},
      } as OutboxMessageRecord,
    ];
    let drain: (() => Promise<unknown>) | undefined;
    const outbox = {
      registerDrainer: (drainer?: () => Promise<unknown>) => {
        drain = drainer;
      },
      claim: async () => claimed.splice(0),
      extendLease: async (_owner: string, ids: string[]) => ids,
      markProcessed: async () => {
        steps.push('marked');
      },
    } as unknown as OutboxService;
    const moduleRef = await Test.createTestingModule({
      providers: [
        {
          provide: OutboxRelayService,
          useValue: new OutboxRelayService(outbox, new EventEmitter2(), queue, queue),
        },
        {
          provide: 'QUEUES',
          useValue: { onApplicationShutdown: () => steps.push('queues closed') },
        },
      ],
    }).compile();
    await moduleRef.init();

    void drain?.();
    await moduleRef.close();

    expect(steps).toEqual(['added', 'marked', 'queues closed']);
  });
});
