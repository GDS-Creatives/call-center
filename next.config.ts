import type { NextConfig } from "next";

// Dev-only LAN/phone testing: comma-separated hostnames/IPs (from .env.local)
// allowed to load Next dev assets. Empty in production.
const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
};

export default nextConfig;
