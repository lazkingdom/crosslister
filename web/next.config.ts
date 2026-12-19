import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native module for the background-removal model.
  serverExternalPackages: ["onnxruntime-node"],
};

export default nextConfig;
