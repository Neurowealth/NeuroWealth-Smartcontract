/** @type {import('next').NextConfig} */
const requiredPublicEnv = [
  'NEXT_PUBLIC_SOROBAN_RPC_URL',
  'NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE',
  'NEXT_PUBLIC_VAULT_CONTRACT_ID',
];
const missingPublicEnv = requiredPublicEnv.filter((name) => !process.env[name]);

if (missingPublicEnv.length > 0) {
  throw new Error(
    `Missing required frontend configuration: ${missingPublicEnv.join(', ')}. ` +
      'Set these variables in frontend/.env.local or in the deployment environment.',
  );
}

const createNextIntlPlugin = require('next-intl/plugin');
const withNextIntl = createNextIntlPlugin(
  './src/i18n/request.ts'
);

const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@stellar/stellar-sdk', '@stellar/freighter-api'],
};

module.exports = withNextIntl(nextConfig);
