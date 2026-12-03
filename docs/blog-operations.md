# Blog operations

The SEO blog lives at `/blog`. It is separate from `/ideas`, which stays the Pinterest-oriented content system.

## How it works

- Posts are JSON files under `storage/blog/posts/`. The `storage/` tree is never replaced by a deploy, so the blog needs no database migration.
- `storage/blog/topics.json` is the queue. It is seeded from `lib/blog/seed-keywords.ts` (the 89-keyword research CSV). Real-language pages are marked `sensitive` and are never written about automatically, because there are no native reviewers. Request those by hand if you want them.
- Every article must pass `lib/blog/quality.ts` before it is saved: word count, keyword placement, no AI filler or em dashes, real examples, exactly one embedded translator, valid translator links, FAQ, and no near-duplicate titles. A failed draft gets one automatic repair pass, then the topic is retried on a later run (3 attempts).
- Articles are attributed to "SayTwist Editorial Team" and carry an AI-assistance note.

## Turning on auto-publishing (production)

Add to `/home/saytwist/htdocs/saytwist.com/.env.local`:

```
BLOG_AUTOPUBLISH_ENABLED=true
BLOG_POSTS_PER_WEEK=3          # 1 to 4
BLOG_DISCORD_WEBHOOK_URL=      # optional, instant ping when a post goes live
```

Add one line to the `saytwist` user's crontab (runs daily; it only publishes when the weekly cadence says a post is due, and never twice within 40 hours):

```
30 7 * * * cd /home/saytwist/htdocs/saytwist.com && /home/saytwist/.nvm/versions/node/v24.20.0/bin/node --env-file=.env.local node_modules/tsx/dist/cli.mjs workers/blog-worker.ts >> /home/saytwist/logs/blog-worker.log 2>&1
```

Run one post immediately with `--force` appended to the worker command.

## Daily report

The Discord briefing has a Blog field: posts published in the last 48 hours, and how many published posts still need an indexing request. Open Admin → Blog and press "Mark indexing requested" after you submit a URL in Search Console.

## Manual posts

Admin → Blog → "Create a post with AI". Give a title or idea, optionally notes, a translator to promote and a format. It generates immediately (about a minute) and publishes or saves a draft.

## Rollback

Unpublish or archive a post from Admin → Blog, or delete its JSON file. Set `BLOG_AUTOPUBLISH_ENABLED=false` to stop the schedule.
