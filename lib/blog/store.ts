import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { blogBlockSchema, blogFaqSchema, type BlogPost, type BlogTopic } from "@/lib/blog/types";

/**
 * File-backed blog store.
 *
 * Posts live under the persistent `storage/` tree, which deploys never replace,
 * so the blog needs no database migration and survives every release. One JSON
 * file per post keeps writes atomic and makes a bad post trivially recoverable.
 */

export function getBlogStorageDir() {
  return process.env.BLOG_STORAGE_DIR?.trim() || path.join(process.cwd(), "storage", "blog");
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function postsDir() {
  return path.join(getBlogStorageDir(), "posts");
}
function topicsFile() {
  return path.join(getBlogStorageDir(), "topics.json");
}
function eventsFile() {
  return path.join(getBlogStorageDir(), "events.jsonl");
}

async function atomicWrite(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, data, { mode: 0o640 });
  await fs.rename(tmp, file);
}

async function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const lock = path.join(getBlogStorageDir(), `.${name}.lock`);
  await fs.mkdir(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // A crashed writer must not wedge the blog: break locks older than 30s.
      const stat = await fs.stat(lock).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > 30_000) {
        await fs.rmdir(lock).catch(() => undefined);
        continue;
      }
      if (Date.now() > deadline) throw new Error("Blog store is busy. Try again.");
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
  }
  try {
    return await task();
  } finally {
    await fs.rmdir(lock).catch(() => undefined);
  }
}

export function isValidBlogSlug(slug: string) {
  return slug.length > 0 && slug.length <= 80 && SLUG.test(slug);
}

function reviveValidPost(raw: unknown): BlogPost | null {
  if (!raw || typeof raw !== "object") return null;
  const post = raw as BlogPost;
  if (typeof post.slug !== "string" || !isValidBlogSlug(post.slug)) return null;
  if (typeof post.title !== "string" || !Array.isArray(post.blocks)) return null;
  // Never render a block shape we did not validate, even if a file was edited by hand.
  const blocks = post.blocks.filter((block) => blogBlockSchema.safeParse(block).success);
  const faq = (post.faq || []).filter((item) => blogFaqSchema.safeParse(item).success);
  return { ...post, blocks, faq };
}

export async function listBlogPosts(): Promise<BlogPost[]> {
  let names: string[] = [];
  try {
    names = await fs.readdir(postsDir());
  } catch {
    return [];
  }
  const posts: BlogPost[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = reviveValidPost(JSON.parse(await fs.readFile(path.join(postsDir(), name), "utf8")));
      if (parsed) posts.push(parsed);
    } catch {
      // A single corrupt file must not take the whole blog down.
    }
  }
  return posts.sort((a, b) => (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt));
}

export async function listPublishedBlogPosts() {
  return (await listBlogPosts()).filter((post) => post.status === "PUBLISHED" && post.publishedAt);
}

export async function getBlogPost(slug: string): Promise<BlogPost | null> {
  if (!isValidBlogSlug(slug)) return null;
  try {
    return reviveValidPost(JSON.parse(await fs.readFile(path.join(postsDir(), `${slug}.json`), "utf8")));
  } catch {
    return null;
  }
}

export async function getPublishedBlogPost(slug: string) {
  const post = await getBlogPost(slug);
  return post && post.status === "PUBLISHED" && post.publishedAt ? post : null;
}

export async function saveBlogPost(post: BlogPost, options: { allowOverwrite?: boolean } = {}) {
  if (!isValidBlogSlug(post.slug)) throw new Error("Invalid blog slug.");
  await withLock("posts", async () => {
    const file = path.join(postsDir(), `${post.slug}.json`);
    if (!options.allowOverwrite) {
      const exists = await fs.stat(file).then(() => true, () => false);
      if (exists) throw new Error(`A blog post with slug "${post.slug}" already exists.`);
    }
    await atomicWrite(file, JSON.stringify(post, null, 2));
  });
}

export async function updateBlogPost(slug: string, patch: (post: BlogPost) => BlogPost) {
  const current = await getBlogPost(slug);
  if (!current) throw new Error("Blog post not found.");
  const next = patch(current);
  await saveBlogPost({ ...next, slug: current.slug, updatedAt: new Date().toISOString() }, { allowOverwrite: true });
  return next;
}

export async function listBlogTopics(): Promise<BlogTopic[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(topicsFile(), "utf8"));
    return Array.isArray(parsed) ? (parsed as BlogTopic[]) : [];
  } catch {
    return [];
  }
}

export async function mutateBlogTopics<T>(task: (topics: BlogTopic[]) => { topics: BlogTopic[]; result: T }): Promise<T> {
  return withLock("topics", async () => {
    const { topics, result } = task(await listBlogTopics());
    await atomicWrite(topicsFile(), JSON.stringify(topics, null, 2));
    return result;
  });
}

export interface BlogEvent {
  type: "PUBLISHED";
  slug: string;
  title: string;
  source: "AUTO" | "MANUAL";
  at: string;
  /** Daily report and Discord ping pick up events they have not announced yet. */
  announced: boolean;
}

export async function appendBlogEvent(event: BlogEvent) {
  await withLock("events", async () => {
    await fs.mkdir(path.dirname(eventsFile()), { recursive: true });
    await fs.appendFile(eventsFile(), `${JSON.stringify(event)}\n`, { mode: 0o640 });
  });
}

export async function listBlogEvents(): Promise<BlogEvent[]> {
  try {
    const raw = await fs.readFile(eventsFile(), "utf8");
    return raw
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as BlogEvent;
        } catch {
          return null;
        }
      })
      .filter((event): event is BlogEvent => Boolean(event));
  } catch {
    return [];
  }
}

export async function markBlogEventsAnnounced(slugs: string[]) {
  if (!slugs.length) return;
  await withLock("events", async () => {
    const events = await listBlogEvents();
    const set = new Set(slugs);
    const next = events.map((event) => (set.has(event.slug) ? { ...event, announced: true } : event));
    await atomicWrite(eventsFile(), next.map((event) => JSON.stringify(event)).join("\n") + "\n");
  });
}
