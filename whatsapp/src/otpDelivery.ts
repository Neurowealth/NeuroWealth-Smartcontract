import twilio from 'twilio';
import { resolveSmsSenderNumber } from './smsConfig';

export async function deliverOTP(phoneNumber: string, code: string): Promise<void> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const fromNumber = resolveSmsSenderNumber();

  if (
    accountSid === undefined || accountSid === '' ||
    authToken === undefined || authToken === '' ||
    fromNumber === undefined || fromNumber === ''
  ) {
    throw new Error('OTP SMS delivery is not configured');
  }

  const client = twilio(accountSid, authToken);
  await client.messages.create({
    body: `Your NeuroWealth verification code is ${code}. It expires in 5 minutes.`,
    from: fromNumber,
    to: phoneNumber,
  });
}