import { AdminTopbar } from "@/components/admin/admin-topbar";
import { BlogCreateForm, BlogRowActions, SkipTopicButton } from "@/components/admin/blog-admin";
import { listBlogPosts, listBlogTopics } from "@/lib/blog/store";
import { loadActiveTranslatorRefs, readBlogSchedule } from "@/lib/blog/runner";

export const dynamic = "force-dynamic";
// Manual generation runs inside the server action and can take a minute or two.
export const maxDuration = 180;

export default async function AdminBlogPage() {
  const [posts, topics, translators] = await Promise.all([listBlogPosts(), listBlogTopics(), loadActiveTranslatorRefs()]);
  const schedule = readBlogSchedule();
  const planned = topics.filter((topic) => topic.status === "PLANNED").sort((a, b) => b.priority - a.priority);
  const failed = topics.filter((topic) => topic.status === "FAILED");

  return (
    <>
      <AdminTopbar title="Blog" subtitle="AI-written SEO guides that send readers to your translators." />
      <main className="space-y-8 p-4 sm:p-6">
        <section className="rounded-2xl border border-border bg-white p-5 text-sm">
          <p className="font-bold text-ink">
            Auto-publishing is {schedule.enabled ? "ON" : "OFF"} · target {schedule.perWeek} posts a week · {planned.length} topics queued
            {failed.length ? ` · ${failed.length} failed` : ""}
          </p>
          <p className="mt-1 text-muted-ink">
            Set BLOG_AUTOPUBLISH_ENABLED=true and BLOG_POSTS_PER_WEEK (1 to 4) in the app environment to change this. Each new post appears in the daily report until you mark indexing as requested.
          </p>
        </section>

        <section>
          <h2 className="font-display mb-3 text-xl font-bold text-ink">Create a post with AI</h2>
          <BlogCreateForm translators={translators.map((item) => ({ slug: item.slug, name: item.name }))} />
        </section>

        <section>
          <h2 className="font-display mb-3 text-xl font-bold text-ink">Posts ({posts.length})</h2>
          <div className="divide-y divide-border rounded-2xl border border-border bg-white">
            {posts.length ? posts.map((post) => (
              <div key={post.slug} className="space-y-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <a href={`/blog/${post.slug}`} target="_blank" rel="noreferrer" className="font-bold text-ink hover:text-brand-700">{post.title}</a>
                  <span className="text-xs font-semibold text-muted-ink">{post.status} · {post.source} · {post.wordCount} words · {(post.publishedAt || post.createdAt).slice(0, 10)}</span>
                </div>
                <BlogRowActions slug={post.slug} status={post.status} needsIndexing={post.status === "PUBLISHED" && !post.indexingRequestedAt} />
              </div>
            )) : <p className="p-4 text-sm text-muted-ink">No posts yet.</p>}
          </div>
        </section>

        <section>
          <h2 className="font-display mb-3 text-xl font-bold text-ink">Upcoming topics</h2>
          <div className="divide-y divide-border rounded-2xl border border-border bg-white">
            {[...planned.slice(0, 15), ...failed].map((topic) => (
              <div key={topic.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span><b className="text-ink">{topic.keyword}</b> <span className="text-muted-ink">· {topic.intent} · {topic.translatorSlug || "any translator"}</span>{topic.lastError ? <span className="block text-xs text-red-700">{topic.lastError}</span> : null}</span>
                <span className="flex items-center gap-3"><span className="text-xs font-semibold text-muted-ink">{topic.status}</span>{topic.status === "PLANNED" ? <SkipTopicButton id={topic.id} /> : null}</span>
              </div>
            ))}
            {!planned.length && !failed.length ? <p className="p-4 text-sm text-muted-ink">The queue fills automatically on the next scheduled run.</p> : null}
          </div>
        </section>
      </main>
    </>
  );
}
