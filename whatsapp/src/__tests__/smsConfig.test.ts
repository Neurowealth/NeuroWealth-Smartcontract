import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

interface CapturedSmsCall {
  from: string;
  to: string;
  body: string;
}

const sentMessages: CapturedSmsCall[] = [];

function fakeTwilioFactory() {
  return {
    messages: {
      create: async (params: CapturedSmsCall) => {
        sentMessages.push(params);
        return { sid: 'SM_test_sid' };
      },
    },
  };
}

for (const key of [
  require.resolve('twilio'),
  path.join(path.dirname(require.resolve('twilio')), 'index.js'),
]) {
  try {
    (require as unknown as { cache: Record<string, unknown> }).cache[key] = {
      id: key,
      filename: key,
      loaded: true,
      exports: fakeTwilioFactory,
      parent: null,
      children: [],
      paths: [],
    };
  } catch {
    // Ignore resolve errors in stripped test environments.
  }
}

import { resolveSmsSenderNumber } from '../smsConfig';
import { smsClient } from '../smsService';
import { deliverOTP } from '../otpDelivery';

describe('WhatsApp SMS sender env resolution (#1334)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    sentMessages.length = 0;
    process.env = {
      ...originalEnv,
      TWILIO_ACCOUNT_SID: 'AC_test_sid',
      TWILIO_AUTH_TOKEN: 'test_auth_token_123456',
    };
    delete process.env.TWILIO_SMS_FROM;
    delete process.env.TWILIO_SMS_FROM_NUMBER;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('prefers canonical TWILIO_SMS_FROM over legacy TWILIO_SMS_FROM_NUMBER', () => {
    process.env.TWILIO_SMS_FROM = '+15550001111';
    process.env.TWILIO_SMS_FROM_NUMBER = '+15550002222';
    assert.equal(resolveSmsSenderNumber(), '+15550001111');
  });

  it('falls back to TWILIO_SMS_FROM_NUMBER when TWILIO_SMS_FROM is unset', () => {
    process.env.TWILIO_SMS_FROM_NUMBER = '+15550002222';
    assert.equal(resolveSmsSenderNumber(), '+15550002222');
  });

  it('uses canonical TWILIO_SMS_FROM across both smsClient.send and deliverOTP', async () => {
    process.env.TWILIO_SMS_FROM = '+15550001111';

    await smsClient.send('whatsapp:+15559998888', 'Code: 123456');
    await deliverOTP('+15559998888', '654321');

    assert.equal(sentMessages.length, 2);
    assert.equal(sentMessages[0]?.from, '+15550001111');
    assert.equal(sentMessages[1]?.from, '+15550001111');
  });

  it('throws clear configuration error referencing TWILIO_SMS_FROM when missing', async () => {
    await assert.rejects(
      () => smsClient.send('+15559998888', 'Code: 123456'),
      /TWILIO_SMS_FROM/,
    );
    await assert.rejects(
      () => deliverOTP('+15559998888', '654321'),
      /OTP SMS delivery is not configured/,
    );
  });
});
