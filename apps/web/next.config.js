/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@seo/ui", "@seo/validators", "@seo/types"],
};

module.exports = nextConfig;
