import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Crosslister",
    short_name: "Crosslister",
    description: "Take item photos on your phone and finish listings on your computer.",
    start_url: "/capture",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#047857",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
