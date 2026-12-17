import { describe, it } from 'node:test';
import assert from 'node:assert';
import { gracefulShutdown } from './index';
import { stopEventListener } from './eventListener';
import { initPool, isPoolClosed } from './db';

describe('Agent Graceful Shutdown Lifecycle (#750)', () => {
  it('stopEventListener stops listener and waits for in-flight polling without error', async () => {
    // Should succeed even if not started
    await stopEventListener(500);
    assert.ok(true);
  });

  it('gracefulShutdown executes clean shutdown across HTTP server and DB pool', async () => {
    initPool();

    let serverClosed = false;
    let remainingConnectionsClosed = false;
    const fakeServer = {
      close: () => {
        serverClosed = true;
        return fakeServer as unknown as import('http').Server;
      },
      closeAllConnections: () => {
        remainingConnectionsClosed = true;
      },
    } as unknown as import('http').Server;

    await gracefulShutdown('SIGTERM', fakeServer, { timeoutMs: 100, exitProcess: false });

    assert.strictEqual(serverClosed, true, 'HTTP server should be closed');
    assert.strictEqual(remainingConnectionsClosed, true, 'stalled HTTP connections should be closed at the drain deadline');
    assert.strictEqual(isPoolClosed(), true, 'DB pool should be closed');

    // Duplicate shutdown signal should be safely ignored
    await gracefulShutdown('SIGINT', fakeServer, { timeoutMs: 100, exitProcess: false });
  });
});
