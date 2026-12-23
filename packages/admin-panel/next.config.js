/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  transpilePackages: ["@stellar/stellar-sdk"],
};

module.exports = nextConfig;
