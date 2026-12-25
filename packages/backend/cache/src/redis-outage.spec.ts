import { createServer, type Server, type Socket } from 'node:net';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RedisCacheService } from './redis-cache.service';

/**
 * A caller of the cache carries on without it when Redis is down, which is
 * only worth something if the failure arrives while the request still has a
 * reader. Over real sockets: what bounds the wait is the client's own options.
 */
describe('RedisCacheService while Redis is out', () => {
  let server: Server;
  let port: number;
  let warn: ReturnType<typeof vi.spyOn>;
  const sockets = new Set<Socket>();

  beforeEach(async () => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    // Accepts, and never answers: a frozen Redis.
    server = createServer((socket) => sockets.add(socket));
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    port = (server.address() as { port: number }).port;
  });

  afterEach(async () => {
    await stopServer();
    vi.restoreAllMocks();
  });

  async function stopServer() {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await new Promise((closed) => server.close(closed));
  }

  function cache() {
    const values: Record<string, unknown> = { 'redis.host': '127.0.0.1', 'redis.port': port };
    return new RedisCacheService({
      get: (key: string) => values[key],
    } as unknown as ConfigService);
  }

  async function elapsed(run: () => Promise<unknown>): Promise<number> {
    const start = performance.now();
    await run();
    return performance.now() - start;
  }

  it('fails a read within seconds when nothing listens, and says so in the log', async () => {
    await stopServer();
    const subject = cache();

    expect(await elapsed(() => expect(subject.get('k')).rejects.toThrow())).toBeLessThan(3_000);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: 'Redis unavailable' }));

    expect(await elapsed(() => subject.onApplicationShutdown())).toBeLessThan(3_000);
  }, 30_000);

  it('fails a read within seconds when Redis accepts and never answers', async () => {
    const subject = cache();

    expect(await elapsed(() => expect(subject.get('k')).rejects.toThrow())).toBeLessThan(3_000);
    expect(await elapsed(() => subject.onApplicationShutdown())).toBeLessThan(3_000);
  }, 30_000);
});
