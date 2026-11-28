import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Freyr — Trading Intelligence",
    short_name: "Freyr",
    description: "Gold-first trading intelligence and market alerts.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0b0c",
    theme_color: "#0b0b0c",
    icons: [{ src: "/freyr-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
