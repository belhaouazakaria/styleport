import { ImageResponse } from "next/og";

import { getPublishedBlogPost } from "@/lib/blog/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "SayTwist blog";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function BlogOpenGraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = await getPublishedBlogPost(slug);
  const title = (post?.title || "The SayTwist Blog").slice(0, 110);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#0F172A", color: "white", fontFamily: "Arial, sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 800 }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: "#14B8A6", display: "flex" }} />
          <span>Say<span style={{ color: "#5EEAD4" }}>Twist</span> Blog</span>
        </div>
        <div style={{ display: "flex", fontSize: title.length > 70 ? 58 : 70, fontWeight: 800, lineHeight: 1.1, letterSpacing: -2 }}>{title}</div>
        <div style={{ display: "flex", gap: 14 }}>
          {["#FF7A59", "#F59E0B", "#60C5F7", "#14B8A6"].map((color) => (
            <div key={color} style={{ width: 120, height: 12, borderRadius: 6, background: color, display: "flex" }} />
          ))}
        </div>
      </div>
    ),
    size,
  );
}
