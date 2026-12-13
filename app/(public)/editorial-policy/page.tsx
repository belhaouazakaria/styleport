import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage } from "@/components/public/legal-page";
import { Footer } from "@/components/sections/footer";
import { Navbar } from "@/components/sections/navbar";
import { getAppSettings } from "@/lib/settings";

// Rendered per request so the navbar uses the logo from admin settings
// (a build-time render has no database and falls back to the default logo).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Editorial Policy",
  description:
    "How SayTwist makes, reviews, updates and retires its translators and guides, how AI is used, and how to report a problem.",
  alternates: { canonical: "/editorial-policy" },
};

export default async function EditorialPolicyPage() {
  const settings = await getAppSettings();

  return (
    <div className="relative overflow-x-hidden">
      <Navbar logoUrl={settings.logoUrl} logoDesktopHeight={settings.logoDesktopHeight} logoMobileHeight={settings.logoMobileHeight} />
      <LegalPage
        title="Editorial Policy"
        intro="How SayTwist translators and guides are made, checked, kept up to date and retired."
        lastUpdated="December 13, 2026"
      >
        <section>
          <h2>What we publish</h2>
          <p>
            SayTwist publishes text translators: small tools that rewrite your text in a particular tone, style or voice
            while keeping what you meant. Some translators also have a full guide with examples, word lists and notes on
            when the style works and when it does not. The blog publishes practical articles about these styles.
          </p>
        </section>

        <section>
          <h2>How AI is used</h2>
          <p>
            The translators run on AI language models, and AI helps us draft new translators, their examples and parts of
            our guides and articles. Each translator follows written instructions, including a rule to preserve the
            original meaning, facts and intent of your text. We tell you this openly because it affects how you should use
            the results: they are drafts to read and adjust, not finished copy.
          </p>
        </section>

        <section>
          <h2>How translators and guides are checked</h2>
          <ul>
            <li>New translators are tested with sample text before they go live, and translators that fail the checks are not published.</li>
            <li>Full guides are read and approved by the SayTwist editorial team before they are published.</li>
            <li>Language translators that we cannot verify with native speakers carry an accuracy notice on the page.</li>
          </ul>
        </section>

        <section>
          <h2>Keeping the catalog useful</h2>
          <p>
            We review how translators are used. Translators that people do not use are retired, and their old address
            permanently redirects to the closest translator we keep, so saved links still lead somewhere useful. Newer or
            less used translators can stay available by direct link while we see whether they are worth featuring. The
            translators we link from our pages are the ones with a full guide or regular use.
          </p>
        </section>

        <section>
          <h2>What we do not publish</h2>
          <ul>
            <li>Translators built to harass, demean or target people or groups.</li>
            <li>Sexual, hateful or violent styles, or styles meant to deceive people about who wrote a message.</li>
            <li>Content that claims to be an official product of a brand, show, game or person.</li>
          </ul>
          <p>
            Some translators are inspired by well-known characters or fictional styles. These are fan-made style tools.
            Character names and trademarks belong to their owners, and SayTwist is not affiliated with or endorsed by them.
          </p>
        </section>

        <section>
          <h2>Corrections and feedback</h2>
          <p>
            If a translator gives a wrong, offensive or misleading result, or a page contains an error, tell us through the{" "}
            <Link href="/contact">contact page</Link> or by email at{" "}
            <a href="mailto:hello@saytwist.com">hello@saytwist.com</a>. We review reports, fix or remove what is wrong, and
            update the page date when a guide changes. You can also leave feedback at the bottom of any translator page.
          </p>
        </section>
      </LegalPage>
      <Footer platformName={settings.platformName} />
    </div>
  );
}
