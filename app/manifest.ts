import type { MetadataRoute } from "next";

/**
 * Web app manifest. All URLs are relative so every host that serves the app
 * (saytwist.com and the translator.whattypeof.com mirror) installs as its own
 * origin. `start_url` carries a source flag so installed launches are visible
 * in analytics.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "SayTwist",
    short_name: "SayTwist",
    description: "Give your words a different twist. Fun text translators in one tap.",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#14b8a6",
    categories: ["entertainment", "utilities"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
