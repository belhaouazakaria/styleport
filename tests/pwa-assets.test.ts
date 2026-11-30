import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import manifest from "@/app/manifest";

describe("installable app assets", () => {
  it("has an installable, host-agnostic manifest", () => {
    const m = manifest();
    expect(m.display).toBe("standalone");
    expect(m.start_url?.startsWith("/")).toBe(true);
    expect(m.scope).toBe("/");
    const sizes = (m.icons || []).map((icon) => `${icon.sizes}:${icon.purpose}`);
    expect(sizes).toContain("192x192:any");
    expect(sizes).toContain("512x512:any");
    expect(sizes).toContain("512x512:maskable");
    for (const icon of m.icons || []) {
      expect(icon.src.startsWith("/")).toBe(true);
      expect(() => readFileSync(path.join(process.cwd(), "public", icon.src))).not.toThrow();
    }
  });

  it("service worker only handles push and never touches page requests", () => {
    const sw = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
    expect(sw).toContain('addEventListener("push"');
    expect(sw).toContain('addEventListener("notificationclick"');
    expect(sw).not.toContain('addEventListener("fetch"');
    expect(sw).not.toContain("caches.");
    expect(sw).toContain("showNotification");
  });
});
