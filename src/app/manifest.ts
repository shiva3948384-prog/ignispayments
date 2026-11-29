import type { MetadataRoute } from "next";
import { SITE } from "@/lib/seo";

// Web app manifest — drives the install prompt and Android splash/theme colours.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SITE.name} — Crypto Payment Gateway`,
    short_name: SITE.name,
    description: SITE.shortDescription,
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#7c3aed",
    categories: ["finance", "business", "productivity"],
    icons: [
      { src: "/brand/v3/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/v3/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/apple-touch-icon-v3.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
