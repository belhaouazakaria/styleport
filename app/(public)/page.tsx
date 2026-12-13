import { HomeSeoSections } from "@/components/public/home-seo-sections";
import { JsonLdScript } from "@/components/seo/json-ld";
import { getBlogIndex, getPublicTranslatorRefs } from "@/lib/blog/data";
import { buildWebsiteJsonLd } from "@/lib/seo/structured-data";
import type { Metadata } from "next";
import { AdDeviceType, AdPageType } from "@prisma/client";

import { CategoryNav } from "@/components/public/category-nav";
import { DiscoveryPagination } from "@/components/public/discovery-pagination";
import { DiscoverySearch } from "@/components/public/discovery-search";
import { FeaturedTranslators } from "@/components/public/featured-translators";
import { TranslatorDirectory } from "@/components/public/translator-directory";
import { Footer } from "@/components/sections/footer";
import { Hero } from "@/components/sections/hero";
import { Navbar } from "@/components/sections/navbar";
import { AdSlot } from "@/components/shared/ad-slot";
import { DISCOVERY_DEFAULT_PAGE_SIZE } from "@/lib/constants";
import { getRenderableAdPlacements } from "@/lib/data/ads";
import {
  filterListedSlugs,
  getDiscoveryResult,
  getHomepageFeaturedTranslators,
  getListedCatalogPage,
  getPublicCategories,
} from "@/lib/data/translators";
import { getAppBaseUrl } from "@/lib/env";
import { getAppSettings } from "@/lib/settings";

interface PageProps {
  searchParams: Promise<{
    q?: string;
    category?: string;
    page?: string;
  }>;
}

export const dynamic = "force-dynamic";

const PUBLIC_DATA_TIMEOUT_MS = 2_000;

const HOME_SEO_TITLE = "AI Text Translator: Rewrite Words in Any Style | SayTwist";
const HOME_SEO_DESCRIPTION =
  "Free AI text translators that rewrite your words in any style: Shakespearean English, Gen Z slang, emoji, fancy English and more. Pick a voice and try it.";
// Highest-demand, indexable translators from the keyword research. Missing or
// retired slugs are skipped automatically.
const HOME_POPULAR_SLUGS = [
  "shakespearean-english-translator",
  "fancy-english-translator",
  "emoji-translator",
  "archaic-english-translator",
  "victorian-language-translator",
  "medieval-talk-translator",
  "rhyming-translator",
  "uwu-translator",
  "meme-translator",
  "jester-translator",
  "sarcastic-translator",
  "love-translator",
];

async function withPublicDataFallback<T>(
  label: string,
  task: Promise<T>,
  fallback: T,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error(`${label} timed out after ${PUBLIC_DATA_TIMEOUT_MS}ms`),
            ),
          PUBLIC_DATA_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    console.error(`[homepage] ${label} unavailable. Using fallback.`, error);
    return fallback;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const params = await searchParams;
  const settings = await getAppSettings();
  const baseUrl = getAppBaseUrl();
  const ogImageUrl = new URL("/og-image.png", baseUrl).toString();
  const homeUrl = new URL("/", baseUrl).toString();
  const platformName = settings.platformName?.trim() || "SayTwist";
  const homepageTitle =
    settings.homepageTitle?.trim() || "Give Your Words a Different Twist";
  const siteTitle = `${platformName} | ${homepageTitle}`;

  const hasSearch = Boolean(params.q?.trim());
  const hasCategory = Boolean(params.category?.trim());
  const hasPagination = Math.max(1, Number(params.page || 1) || 1) > 1;

  return {
    // The visible H1 stays brand-led and editable in admin; the search title
    // carries the phrases people actually search for.
    title: { absolute: HOME_SEO_TITLE },
    description: HOME_SEO_DESCRIPTION,
    alternates: {
      canonical: hasCategory || hasSearch ? "/" : "/",
    },
    openGraph: {
      title: siteTitle,
      description: HOME_SEO_DESCRIPTION,
      type: "website",
      url: homeUrl,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: "SayTwist",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: siteTitle,
      description: HOME_SEO_DESCRIPTION,
      images: [ogImageUrl],
    },
    robots: hasSearch || hasCategory || hasPagination
      ? {
          index: false,
          follow: true,
        }
      : undefined,
  };
}

export default async function HomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const settings = await getAppSettings();

  const q = (params.q || "").trim() || undefined;
  const category = (params.category || "").trim() || undefined;
  const useNewestCatalog = !q && !category;
  const page = Math.max(1, Number(params.page || 1) || 1);
  const pageSize = settings.discoveryPageSize || DISCOVERY_DEFAULT_PAGE_SIZE;

  // The unfiltered homepage renders the listed catalog (full guides first, then
  // the most used), not discovery's
  // separately sorted translator results. Load only cached categories here
  // instead of performing a redundant count + full translator query.
  const discoveryTask = useNewestCatalog
    ? withPublicDataFallback("categories", getPublicCategories(), []).then((categories) => ({
        translators: [],
        total: 0,
        page,
        pageSize,
        totalPages: 1,
        categories,
        q,
        category,
      }))
    : withPublicDataFallback(
        "discovery",
        getDiscoveryResult({ q, category, page, pageSize }),
        {
          translators: [],
          total: 0,
          page,
          pageSize,
          totalPages: 1,
          categories: [],
          q,
          category,
        },
      );

  const showSeoSections = useNewestCatalog && page === 1;
  const [discovery, newestCatalog, featured, desktopAds, mobileAds, popular, blogPosts] =
    await Promise.all([
      discoveryTask,
      useNewestCatalog
        ? withPublicDataFallback(
            "translator catalog",
            getListedCatalogPage({ page, pageSize }),
            {
              translators: [],
              total: 0,
              page,
              pageSize,
              totalPages: 1,
            },
          )
        : Promise.resolve(null),
      withPublicDataFallback(
        "featured translators",
        getHomepageFeaturedTranslators(6),
        [],
      ),
      withPublicDataFallback(
        "desktop ads",
        getRenderableAdPlacements({
          pageType: AdPageType.HOMEPAGE,
          deviceType: AdDeviceType.DESKTOP,
        }),
        [],
      ),
      withPublicDataFallback(
        "mobile ads",
        getRenderableAdPlacements({
          pageType: AdPageType.HOMEPAGE,
          deviceType: AdDeviceType.MOBILE,
        }),
        [],
      ),
      showSeoSections
        ? withPublicDataFallback("popular translators", filterListedSlugs(HOME_POPULAR_SLUGS).then(getPublicTranslatorRefs), [])
        : Promise.resolve([]),
      showSeoSections
        ? withPublicDataFallback("blog teasers", getBlogIndex(), [])
        : Promise.resolve([]),
    ]);
  const catalogTranslators =
    useNewestCatalog && newestCatalog
      ? newestCatalog.translators
      : discovery.translators;
  const catalogTotal =
    useNewestCatalog && newestCatalog ? newestCatalog.total : discovery.total;
  const catalogPage =
    useNewestCatalog && newestCatalog ? newestCatalog.page : discovery.page;
  const catalogTotalPages =
    useNewestCatalog && newestCatalog
      ? newestCatalog.totalPages
      : discovery.totalPages;

  return (
    <div className="relative overflow-x-hidden">
      <JsonLdScript
        data={buildWebsiteJsonLd({
          baseUrl: getAppBaseUrl().toString(),
          platformName: settings.platformName?.trim() || "SayTwist",
        })}
      />
      <Navbar
        logoUrl={settings.logoUrl}
        logoDesktopHeight={settings.logoDesktopHeight}
        logoMobileHeight={settings.logoMobileHeight}
      />
      <main className="pb-10">
        <Hero
          title={settings.homepageTitle}
          subtitle={settings.homepageSubtitle}
        />

        <section
          id="search-translators"
          className="mx-auto mt-2 w-full max-w-7xl space-y-4 px-4 sm:px-6 lg:px-8"
        >
          <div>
            <p className="section-kicker">Find your flavor</p>
            <p className="text-muted-ink mt-1 text-sm">
              {settings.catalogIntro}
            </p>
          </div>
          <div className="min-w-0">
            <DiscoverySearch q={q || ""} category={category} />
          </div>
          <div id="categories">
            <CategoryNav
              categories={discovery.categories}
              activeCategory={category}
              q={q}
            />
          </div>
        </section>

        {desktopAds.length ? (
          <section className="mx-auto mt-6 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <AdSlot
              placement={desktopAds[0]}
              adSenseClientId={settings.adSenseClientId}
            />
          </section>
        ) : null}

        {settings.featuredTranslatorsEnabled ? (
          <FeaturedTranslators
            translators={featured}
            sectionId="featured-translators"
          />
        ) : null}

        {desktopAds.length > 1 ? (
          <section className="mx-auto mt-6 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <AdSlot
              placement={desktopAds[1]}
              adSenseClientId={settings.adSenseClientId}
            />
          </section>
        ) : null}

        <section
          id="translator-catalog"
          className="mx-auto mt-12 w-full max-w-7xl px-4 sm:px-6 lg:px-8"
        >
          <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="section-kicker">Pick a voice</p>
              <h2 className="font-display text-ink mt-1 text-3xl font-bold tracking-tight sm:text-4xl">
                {useNewestCatalog ? "Most used translators" : "Matching translators"}
              </h2>
            </div>
            <p className="text-muted-ink text-sm">
              {catalogTotal} result{catalogTotal === 1 ? "" : "s"}
            </p>
          </div>
          <TranslatorDirectory
            translators={catalogTranslators}
            searchQuery={discovery.q}
          />
          <div className="mt-6">
            <DiscoveryPagination
              page={catalogPage}
              totalPages={catalogTotalPages}
              q={discovery.q}
              category={discovery.category}
            />
          </div>
        </section>

        {showSeoSections ? (
          <HomeSeoSections
            popular={popular}
            posts={blogPosts.slice(0, 3).map((post) => ({ slug: post.slug, title: post.title, excerpt: post.excerpt, publishedAt: post.publishedAt, wordCount: post.wordCount }))}
          />
        ) : null}

        {mobileAds.length ? (
          <section className="mx-auto mt-8 w-full max-w-7xl px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6 md:hidden">
            <AdSlot
              placement={mobileAds[0]}
              adSenseClientId={settings.adSenseClientId}
            />
          </section>
        ) : null}
      </main>
      <Footer platformName={settings.platformName} />
    </div>
  );
}
