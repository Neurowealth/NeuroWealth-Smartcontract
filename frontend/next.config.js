/** @type {import('next').NextConfig} */
// Public environment validation lives in src/lib/config.ts so browser and
// build-time consumers share one typed source of truth.
const createNextIntlPlugin = require('next-intl/plugin');
const withNextIntl = createNextIntlPlugin(
  './src/i18n/request.ts'
);

const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@stellar/stellar-sdk', '@stellar/freighter-api'],
  // This app is self-contained (own lockfile, not a root workspace member);
  // pin the tracing root so standalone output is not nested under a parent
  // directory when built inside the monorepo checkout.
  outputFileTracingRoot: __dirname,
  // Standalone output is opt-in via NEXT_OUTPUT_STANDALONE=true, which the
  // Dockerfile sets for image builds. `next start` does not support
  // output: 'standalone', so keeping it off by default preserves the
  // documented `npm run build && npm start` workflow for local/prod use.
  ...(process.env.NEXT_OUTPUT_STANDALONE === 'true'
    ? { output: 'standalone' }
    : {}),
};

module.exports = withNextIntl(nextConfig);
