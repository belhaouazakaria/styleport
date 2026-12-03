import { ImageResponse } from "next/og";

import { SayTwistOgCard } from "@/lib/og-card";

export const runtime = "edge";
export const alt = "SayTwist: AI translators that give your words a different twist";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(<SayTwistOgCard />, { ...size });
}
