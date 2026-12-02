import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Acesso pelo tailnet (dev server atrás do `tailscale serve`)
  allowedDevOrigins: ["manga10p.tail2c8596.ts.net"],
};

export default nextConfig;
