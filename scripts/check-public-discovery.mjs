/* Offline regression checks of actual SEO/page modules with small UI fixtures.
 * No HTTP, database or real browser/device access. Not an indexing guarantee.
 * Run: node scripts/check-public-discovery.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { loadCourseOutline } from "./check-israel-seo-batch.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => fs.readFileSync(root + path, "utf8");
const site = "https://www.alphatraders.co.il";
const jsx = (type, props) => typeof type === "function" ? type(props ?? {}) : ({ type, props: props ?? {} });
function load(path, dependencies = {}) {
  const output = ts.transpileModule(read(path), {
    fileName: path, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.equal(output.diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error).length, 0, path);
  const loadedModule = { exports: {} };
  vm.runInNewContext(output.outputText, {
    module: loadedModule, exports: loadedModule.exports,
    require(name) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      if (name === "@/lib/israel-guides") return load("src/lib/israel-guides.ts");
      if (name === "server-only") return {};
      if (name === "@/lib/site-url") return { getSiteUrl: () => site };
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      throw new Error(`Unexpected dependency ${name} in ${path}`);
    },
  });
  return loadedModule.exports;
}
const indexing = load("src/lib/seo-indexing.ts");
const currencyText = load("src/components/ui/currency-text.tsx", {
  "@/lib/accent-text": load("packages/contracts/src/display-amount.ts"),
});
const seo = load("src/lib/seo.ts", {
  "@/lib/accent-text": load("packages/contracts/src/display-amount.ts"),
  "@/lib/seo-indexing": indexing,
  "@/lib/brand": { BRAND_NAME: "Alpha Traders", BRAND_PRIMARY_NAME: "Alpha Traders", BRAND_SUPPORT_EMAIL: "test@example.invalid", BRAND_OFFICIAL_SOCIALS: [] },
  "@/lib/public-trust": { getPublicTrustFaqs: () => [] },
});
const breadcrumb = load("src/lib/seo-breadcrumb.ts");
const navigation = load("src/components/seo/public-discovery-breadcrumbs.tsx", { "next/link": { default: "test-link" } });
const mentorshipOffer = load("src/lib/ict-mentorship-offer.ts");
const robots = load("src/app/robots.ts", { "@/lib/seo-indexing": indexing }).default();
const sitemap = load("src/app/sitemap.ts", {
  "@/lib/ict-mentorship-offer": mentorshipOffer,
}).default();
const pages = ["start", "learn-trading-free", "buy-usdt-israel", "learn-with-mark"];
const publicPages = pages.filter(name => name !== "learn-with-mark");
const variants = ["en", "ar"];
const learningNextStep = load("src/components/academy/learning-next-step.tsx", {
  "@/i18n/navigation": { Link: "test-link" },
  "@/components/ui/button": { buttonVariants: () => "test-button" },
});
const freeCourseEntry = load("src/components/academy/free-course-entry.tsx", {
  "@alpha-traders/contracts": load("packages/contracts/src/interface-access.ts"),
  "@/components/auth/canonical-session-provider": { useOptionalCanonicalSession: () => ({ user: null }) },
  "@/i18n/navigation": { Link: "test-link" },
});
const courseOutline = loadCourseOutline();
const page = (name) => load(`src/app/[locale]/${name}/page.tsx`, {
  "next/link": { default: "test-link" },
  "@/lib/brand": { BRAND_OFFICIAL_SOCIALS: ["https://www.instagram.com/mark_jozen/", "https://www.tiktok.com/@mark_jozen"] },
  "@/components/seo/quote-comparison": { QuoteComparison: "quote-comparison" },
  "@/components/seo/guide-share": { GuideShare: "guide-share" },
  "lucide-react": { Headphones: "test-icon" },
  "@/components/ui/currency-text": currencyText,
  "@/lib/auth": { getCurrentSessionUser: async () => ({ id: "signed-in-learner" }) },
  "@/lib/protected-page": { getSignedOutPageDestination: () => { throw new Error("Authenticated fixture must not redirect"); } },
  "next/navigation": { redirect: () => { throw new Error("Authenticated fixture must not redirect"); } },
  "@/lib/ict-mentorship-offer": mentorshipOffer,
  "@/lib/seo": seo,
  "@/lib/seo-breadcrumb": breadcrumb,
  "@/components/seo/public-discovery-breadcrumbs": navigation,
  "@/i18n/navigation": { Link: "test-link" },
  "@/components/ui/button": { buttonVariants: () => "test-button" },
  "@/components/sections/contact/contact-form": { ContactForm: "test-contact-form" },
  "@/components/academy/learning-next-step": learningNextStep,
  "@/components/academy/free-course-entry": freeCourseEntry,
  "@/components/academy/public-course-outline": courseOutline,
  "@/components/academy/candle-example": load("src/components/academy/candle-example.tsx"),
  "@/components/academy/learning-share-actions": { LearningShareActions: "test-share-actions" },
});
function walk(value, predicate) {
  if (Array.isArray(value)) return value.flatMap((child) => walk(child, predicate));
  if (!value || typeof value !== "object") return [];
  return [...(predicate(value) ? [value] : []), ...walk(value.props?.children, predicate)];
}
function visibleText(value) {
  if (Array.isArray(value)) return value.map(visibleText).join("");
  if (value && typeof value === "object") return value.type === "script" ? "" : visibleText(value.props?.children);
  return value == null || typeof value === "boolean" ? "" : String(value);
}
for (const route of indexing.PRIVATE_SEARCH_ROUTE_NAMES) {
  test(`private metadata stays noindex: ${route}`, () => {
    for (const locale of variants) {
      for (const path of [`/${route}`, `/${route}/synthetic`, `/${locale}/${route}?next=example#part`]) {
        assert.equal(indexing.isPrivateSearchPath(path), true);
        const metadata = seo.buildPageMetadata({ locale, path, title: "Fixture", description: "Fixture" });
        assert.equal(metadata.robots.index, false);
        assert.equal(metadata.robots.follow, false);
      }
      for (const rule of robots.rules) assert.ok(rule.disallow.includes(`/${locale}/${route}`));
    }
  });
}
test("route policy does not hide similarly named public pages", () => {
  for (const path of ["", "/", "/en", "/ar", "/seller-disclaimer", "/academy-guide", ...publicPages.map((p) => `/${p}`)]) {
    assert.equal(indexing.isPrivateSearchPath(path), false, path);
  }
  assert.equal(indexing.isPrivateSearchPath("/api/private"), true);
});
for (const locale of variants) {
  for (const name of pages) {
    test(`${locale}/${name}: canonical, locale alternatives and social metadata agree`, async () => {
      const metadata = await page(name).generateMetadata({ params: Promise.resolve({ locale }) });
      assert.equal(metadata.alternates.canonical, `${site}/${locale}/${name}`);
      assert.equal(metadata.openGraph.url, metadata.alternates.canonical);
      assert.equal(metadata.alternates.languages.ar, `${site}/ar/${name}`);
      assert.equal(metadata.alternates.languages.en, `${site}/en/${name}`);
      assert.equal(metadata.alternates.languages["x-default"], `${site}/en/${name}`);
      assert.equal(metadata.robots?.index === false, name === "learn-with-mark");
      assert.equal(/[\u0600-\u06ff]/u.test(metadata.description), locale === "ar");
      assert.ok(metadata.title.length > 10 && metadata.description.length > 30);
    });
    test(`${locale}/${name}: one heading, valid breadcrumbs and FAQ matching visible content`, async () => {
      const view = await page(name).default({ params: Promise.resolve({ locale }) });
      assert.equal(walk(view, (node) => node.type === "h1").length, 1);
      const data = walk(view, (node) => node.type === "script" && node.props.type === "application/ld+json")
        .map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html));
      const trail = data.find((entry) => entry["@type"] === "BreadcrumbList");
      assert.ok(trail);
      assert.equal(trail.itemListElement.at(-1).item, `${site}/${locale}/${name}`);
      trail.itemListElement.forEach((item, index) => assert.equal(item.position, index + 1));
      const faq = data.find((entry) => entry["@type"] === "FAQPage");
      assert.ok(faq?.mainEntity.length);
      const [section] = walk(view, (node) => node.props.id === "faq");
      assert.ok(section);
      const questions = walk(section, (node) => node.type === "h3" || node.type === "summary");
      const answers = walk(section, (node) => node.type === "p");
      assert.equal(questions.length, faq.mainEntity.length);
      assert.equal(answers.length, questions.length);
      faq.mainEntity.forEach((item, index) => {
        assert.equal(visibleText(questions[index]), item.name);
        assert.equal(visibleText(answers[index]), item.acceptedAnswer.text);
      });
      assert.equal(walk(view, (node) => node.type === "form").length, 0);
    });
  }
  test(`${locale}: course handoff preserves locale and existing sign-in destination`, async () => {
    const view = await page("learn-trading-free").default({ params: Promise.resolve({ locale }) });
    const links = walk(view, (node) => node.type === "test-link").map((node) => node.props.href);
    assert.ok(links.some((href) => typeof href === "object" && href.pathname === "/login" && href.query?.redirectTo === `/${locale}/academy`));
    assert.ok(!links.some((href) => typeof href === "string" && href.startsWith("/lessons/")));
  });
  test(`${locale}: marketplace guide uses the existing gated exchange entry`, async () => {
    const view = await page("buy-usdt-israel").default({ params: Promise.resolve({ locale }) });
    assert.ok(walk(view, (node) => node.type === "test-link").some((node) => node.props.href === "/usdt-exchange"));
  });
}
test("sitemap contains unique official public URLs and all six discovery variants", () => {
  const urls = sitemap.map((entry) => entry.url);
  assert.equal(urls.length, new Set(urls).size);
  for (const url of urls) {
    const parsed = new URL(url);
    assert.equal(parsed.origin, site);
    assert.equal(indexing.isPrivateSearchPath(parsed.pathname), false, url);
  }
  for (const locale of variants) for (const name of publicPages) assert.ok(urls.includes(`${site}/${locale}/${name}`));
});
test("crawler policy retains private exclusions and the public discovery allowance", () => {
  assert.equal(robots.sitemap, `${site}/sitemap.xml`);
  assert.ok(robots.rules.some((rule) => rule.userAgent === "*" && rule.allow === "/"));
  const ai = robots.rules.find((rule) => rule.userAgent === "OAI-SearchBot");
  assert.ok(ai);
  for (const locale of variants) for (const name of publicPages) assert.ok(ai.allow.includes(`/${locale}/${name}`));
  for (const rule of robots.rules) assert.ok(rule.disallow.includes("/api/"));
});
test("JSON-LD serialization prevents script-breakout text", () => {
  const input = { description: "</script><script>example</script>" };
  const output = seo.serializeJsonLd(input);
  assert.equal(output.includes("<"), false);
  assert.equal(JSON.parse(output).description, input.description);
});
test("FAQ schema preserves copy and matches the visible monetary presentation", () => {
  const faqs = [
    { question: "Does the programme cost ₪6030?", answer: "Tuition is ₪6,030 or ₪6,750. Price +10% Dec 1; deadline 31-12-2026." },
    { question: "هل الرسوم ₪6030؟", answer: "الرسوم ₪6,030 أو ₪6,750. السعر +١٠٪؛ الموعد 31-12-2026." },
  ];
  const before = JSON.stringify(faqs);
  const schema = seo.buildFaqSchema({ locale: "en", path: "/learn-with-mark", faqs });
  assert.equal(schema.mainEntity[0].name, "Does the programme cost ₪6,030.00?");
  assert.equal(schema.mainEntity[0].acceptedAnswer.text, "Tuition is ₪6,030.00 or ₪6,750.00. Price +10% Dec 1; deadline 31-12-2026.");
  assert.equal(schema.mainEntity[1].acceptedAnswer.text, "الرسوم ₪6,030.00 أو ₪6,750.00. السعر +١٠٪؛ الموعد 31-12-2026.");
  schema.mainEntity.forEach((item, index) => {
    assert.equal(item.name, visibleText(currencyText.currencyText(faqs[index].question)));
    assert.equal(item.acceptedAnswer.text, visibleText(currencyText.currencyText(faqs[index].answer)));
  });
  assert.equal(JSON.stringify(faqs), before);
});
test("founder description matches the requested language", async () => {
  const founder = load("src/app/[locale]/founder/page.tsx", {
    "@/lib/seo": seo, "@/components/sections/founder/founder-page": { FounderPage: "fixture-founder" },
  });
  for (const locale of variants) {
    const metadata = await founder.generateMetadata({ params: Promise.resolve({ locale }) });
    assert.equal(/[\u0600-\u06ff]/u.test(metadata.description), locale === "ar");
    assert.equal(metadata.alternates.canonical, `${site}/${locale}/founder`);
  }
});
test("production build retains the owner gate and requires discovery tests", () => {
  const { scripts } = JSON.parse(read("package.json"));
  assert.match(scripts.build, /npm run test:seo-discovery && npm run test:owner-analytics && node scripts\/build-production\.mjs/);
  assert.equal(scripts["test:seo-discovery"], "node scripts/check-public-discovery.mjs");
});

for (const locale of variants) {
  for (const name of pages) {
    test(`${locale}/${name}: visible breadcrumb navigation matches structured data`, async () => {
      const view = await page(name).default({ params: Promise.resolve({ locale }) });
      const trails = walk(view, (node) => node.type === "nav" && node.props["aria-label"] === (locale === "ar" ? "مسار التصفح" : "Breadcrumb"));
      assert.equal(trails.length, 1);
      assert.equal(trails[0].props.dir, locale === "ar" ? "rtl" : "ltr");
      const schema = walk(view, (node) => node.type === "script")
        .map((node) => JSON.parse(node.props.dangerouslySetInnerHTML.__html))
        .find((item) => item["@type"] === "BreadcrumbList");
      const links = walk(trails[0], (node) => node.type === "test-link");
      assert.equal(links.length, schema.itemListElement.length - 1);
      links.forEach((link, index) => {
        assert.equal(link.props.href, schema.itemListElement[index].item);
        assert.equal(visibleText(link), schema.itemListElement[index].name);
        const url = new URL(link.props.href);
        assert.equal(url.origin, site);
        assert.equal(indexing.isPrivateSearchPath(url.pathname), false);
        assert.ok(sitemap.some((entry) => entry.url === url.href));
      });
      const current = walk(trails[0], (node) => node.props?.["aria-current"] === "page");
      assert.equal(current.length, 1);
      assert.equal(visibleText(current[0]), schema.itemListElement.at(-1).name);
      assert.equal(current[0].props.href, undefined);
    });
  }
  for (const alias of ["usdt-ils", "p2p-usdt-israel"]) {
    test(`${locale}/${alias}: existing legacy redirect keeps the canonical public destination`, async () => {
      const legacy = load(`src/app/[locale]/${alias}/page.tsx`, {
        "next/navigation": { permanentRedirect: (destination) => { throw Object.assign(new Error("redirect fixture"), { destination }); } },
      });
      await assert.rejects(legacy.default({ params: Promise.resolve({ locale }) }), (error) => error.destination === `${"/" + locale}/buy-usdt-israel`);
      assert.equal(sitemap.some((entry) => entry.url === `${site}/${locale}/${alias}`), false);
    });
  }
}
test("empty breadcrumb input does not render an empty landmark", () => {
  assert.equal(navigation.PublicDiscoveryBreadcrumbs({ locale: "en", items: [] }), null);
});
test("start title leaves the shared brand suffix to the root template", async () => {
  assert.match(read("src/lib/site-metadata.ts"), /template: `%s \| \$\{BRAND_NAME\}`/);
  for (const locale of variants) {
    const metadata = await page("start").generateMetadata({ params: Promise.resolve({ locale }) });
    assert.equal(typeof metadata.title, "string");
    assert.equal(metadata.title.includes("Alpha Traders"), false);
    assert.equal(/[\u0600-\u06ff]/u.test(metadata.title), locale === "ar");
  }
});
test("AI public directory lists canonical sitemap pages; account entry stays separate", () => {
  const text = read("public/llms.txt");
  const directory = text.split(/Useful public discovery pages:\r?\n/)[1]?.split("## Access model")[0];
  assert.ok(directory);
  const urls = directory.match(/https:\/\/www\.alphatraders\.co\.il\/[^\s]+/g) ?? [];
  assert.ok(urls.length >= 10);
  assert.equal(urls.length, new Set(urls).size);
  for (const url of urls) {
    assert.ok(sitemap.some((entry) => entry.url === url), url);
    assert.equal(indexing.isPrivateSearchPath(new URL(url).pathname), false);
  }
  for (const locale of variants) for (const name of publicPages) assert.ok(urls.includes(`${site}/${locale}/${name}`));
  assert.doesNotMatch(directory, /\/usdt-ils\b|\/p2p-usdt-israel\b|\/usdt-exchange\b/);
  assert.match(text.split("## Access model")[1] ?? "", /Marketplace entry \(sign-in required\): https:\/\/www\.alphatraders\.co\.il\/en\/usdt-exchange/);
  assert.match(text, /sign-in with a verified email/);
});
