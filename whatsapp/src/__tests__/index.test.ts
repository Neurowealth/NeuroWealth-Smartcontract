/**
 * Integration tests for the Express app wiring in index.ts (#1298).
 *
 * The app is imported (not started) so tests can bind an ephemeral port.
 * Required env vars are set before the import because bootstrapEnv validates
 * the environment at module load.
 */

process.env.ENCRYPTION_KEY = 'test-encryption-key-at-least-32-chars!!';
process.env.PHONE_HASH_SALT = 'test-phone-hash-salt-0000';
process.env.DATABASE_URL = 'postgres://user:pass@127.0.0.1:1/neurowealth';
process.env.TWILIO_SKIP_SIGNATURE_VALIDATION = 'true';
process.env.SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
process.env.VAULT_CONTRACT_ID = 'CTEST_VAULT_CONTRACT_ID';

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { app } from '../index';

let server: Server;
let baseUrl: string;

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(() => {
  server.close();
});

describe('webhook body size limits (#1298)', () => {
  test('rejects an oversized urlencoded webhook body with 413', async () => {
    const body = new URLSearchParams({
      From: 'whatsapp:+15550009999',
      Body: 'A'.repeat(20 * 1024),
    }).toString();

    const res = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    assert.equal(res.status, 413);
  });

  test('rejects an oversized JSON webhook body with 413', async () => {
    const res = await fetch(`${baseUrl}/api/whatsapp/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ MessageSid: 'SM1', pad: 'A'.repeat(20 * 1024) }),
    });

    assert.equal(res.status, 413);
  });

  test('a normal-sized Twilio callback is not rejected by the body parser', async () => {
    const body = new URLSearchParams({
      From: 'whatsapp:+15550009999',
      Body: 'balance',
    }).toString();

    const res = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    // The body parser accepts the payload; whatever the handler then does
    // (DB is unreachable in tests) is irrelevant — it must not be a 413.
    assert.notEqual(res.status, 413);
  });

  test('health endpoint is unaffected', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { status: string };
    assert.equal(json.status, 'ok');
  });
});
