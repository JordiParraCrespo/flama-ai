import { createServer, type Server, type Socket } from 'node:net';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RedisThrottlerStorage } from '../infrastructure/redis-throttler.adapter';

/**
 * Every request waits on this counter, so what it does when Redis is out is
 * what the whole API does. Over real sockets: the bound is the client's own
 * option.
 */
describe('RedisThrottlerStorage while Redis is out', () => {
  let server: Server;
  let storage: RedisThrottlerStorage;
  const sockets = new Set<Socket>();
  const received: string[] = [];

  beforeEach(async () => {
    received.length = 0;
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    // Answers the handshake and nothing after it: a Redis that froze.
    const handshake: Record<string, string> = {
      hello: '%1\r\n+server\r\n+redis\r\n',
      client: '+OK\r\n',
      info: '$9\r\nloading:0\r\n',
    };
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on('data', (chunk) => {
        for (const [, name] of chunk.toString().matchAll(/\*\d+\r\n\$\d+\r\n(\w+)/g)) {
          const command = name.toLowerCase();
          received.push(command);
          if (command in handshake) socket.write(handshake[command]);
        }
      });
    });
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    const values: Record<string, unknown> = {
      'redis.host': '127.0.0.1',
      'redis.port': (server.address() as { port: number }).port,
    };
    storage = new RedisThrottlerStorage({
      get: (key: string) => values[key],
    } as unknown as ConfigService);
  });

  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise((closed) => server.close(closed));
    vi.restoreAllMocks();
  });

  it('lets the request through within seconds when Redis stops answering', async () => {
    const count = () => storage.increment('ip:1', 60_000, 100, 0, 'default');
    // Until the socket is up the counter is refused at once, which is not the case here.
    await vi.waitFor(() => expect(received).toContain('info'));
    await vi.waitFor(
      async () => {
        const start = performance.now();
        await expect(count()).resolves.toMatchObject({ isBlocked: false, totalHits: 0 });
        expect(performance.now() - start).toBeLessThan(3_000);
        expect(received).toContain('eval');
      },
      { timeout: 4_000 },
    );

    await storage.onApplicationShutdown();
  });
});
