// Timeweb Cloud static build. Only public pages are routed in this Next project.
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const site = "build/landing";
const app = join(site, "src/app");
mkdirSync(app, { recursive: true });

for (const name of [
  "@landing", "about", "open", "terms", "privacy", "personal-data", "guides", "blog",
  "layout.tsx", "not-found.tsx", "globals.css", "dawn.css", "controls.css", "robots.ts", "sitemap.ts",
  "favicon.ico", "icon.png", "apple-icon.png",
]) {
  cpSync(join("src/app", name), join(app, name), { recursive: true });
}
for (const file of ["robots.ts", "sitemap.ts"]) {
  appendFileSync(join(app, file), '\nexport const dynamic = "force-static";\n');
}
// The public home renders the @landing slot with no WebApp behind it.
writeFileSync(join(app, "page.tsx"), "export default function Home() { return null; }\n");
writeFileSync(join(site, "tsconfig.json"), JSON.stringify({
  extends: "../../tsconfig.json",
  include: ["next-env.d.ts", "src/**/*.tsx", "src/**/*.ts", ".next/types/**/*.ts"],
  compilerOptions: { paths: { "@/*": ["../../src/*"] } },
}));
writeFileSync(join(site, "next.config.mjs"), `
import { resolve } from "node:path";
export default {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    root: resolve(import.meta.dirname, "../.."),
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};
`);

// The original web workspace imports these fonts. Keep them on the standalone site.
writeFileSync(join(app, "globals.css"), readFileSync("src/app/globals.css", "utf8") + `
@source "../../../../src/components";
@font-face { font-family: "Between Manrope"; src: url("/fonts/Manrope-Regular.ttf"); font-weight:400; font-display:swap; }
@font-face { font-family: "Between Manrope"; src: url("/fonts/Manrope-SemiBold.ttf"); font-weight:600; font-display:swap; }
`);
for (const name of [
  ...readdirSync("public/landing/chapters").filter(name => name.endsWith(".webp"))
    .map(name => join("landing/chapters", name)),
  "fonts", "between-raccoon-mark.svg", "raccoon-rounded.svg", "telegram-mark.svg", "max-mark.svg",
  ...readdirSync("public").filter(name => /^(google|yandex).*\.html$/.test(name)),
  ...readdirSync("public/landing").filter(name => /^(between-chat-|guide-|og\.png)/.test(name))
    .map(name => join("landing", name)),
]) {
  cpSync(join("public", name), join(site, "public", name), { recursive: true });
}

execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", site], {
  stdio: "inherit",
  env: { ...process.env, BETWEEN_LANDING_ONLY: "1", NEXT_PUBLIC_STATIC_LANDING: "1" },
});

// IndexNow verifies ownership by reading this public file from the host.
const indexNowKey = "ffe811ab81fe035c02dd2f8358a705c8";
writeFileSync(join(site, "out", indexNowKey + ".txt"), indexNowKey);

// Fail the deploy if the landing or its QR destination depends on backend redirects.
for (const page of ["index.html", "open/index.html"]) {
  const html = readFileSync(join(site, "out", page), "utf8");
  if (!html.includes('href="https://t.me/') || !html.includes('href="https://max.ru/') ||
      html.includes('href="/go/')) throw new Error("Missing direct messenger links in " + page);
}

// Preserve previously shared links and clicks from cached versions of the landing.
// Use the same public destinations as the QR chooser, never a URL from a query string.
const chooser = readFileSync(join(site, "out/open/index.html"), "utf8");
for (const [name, label, pattern] of [
  ["telegram", "Telegram", /href="(https:\/\/t\.me\/[\w-]+)"/],
  ["max", "MAX", /href="(https:\/\/max\.ru\/[\w-]+)"/],
]) {
  const destination = chooser.match(pattern)?.[1];
  if (!destination) throw new Error("Missing bot link for " + label);
  const dir = join(site, "out/go", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), `<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=${destination}">
<title>Between в ${label}</title></head>
<body><a href="${destination}">Открыть Between в ${label}</a></body></html>`);
}

// Public reading pages must work for people and crawlers without hydration.
const catalog = readFileSync(join(site, "out/blog/index.html"), "utf8").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const sitemap = readFileSync(join(site, "out/sitemap.xml"), "utf8");
for (const [, url] of sitemap.matchAll(/<loc>(https:\/\/[^<]+)<\/loc>/g)) {
  const { pathname } = new URL(url);
  if (!url.startsWith("https://feelbetween.app/") || !pathname.endsWith("/")) throw new Error("Noncanonical sitemap URL " + url);
  const html = readFileSync(join(site, "out", pathname, "index.html"), "utf8");
  const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  if (!body.includes(`rel="canonical" href="${url}"`) || body.includes("noindex") ||
      !body.includes('<meta name="description"') || body.match(/<h1\b/g)?.length !== 1 ||
      (pathname !== "/blog/" && /^\/(blog|guides)\//.test(pathname) && !catalog.includes(`href="${pathname}"`))) {
    throw new Error("Missing blog link or metadata for " + url);
  }
  if (/^\/(blog|guides)\/[^/]+\/$/.test(pathname)) {
    const schemas = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(([, json]) => { const data = JSON.parse(json); return data["@graph"] ?? data; });
    if (!schemas.some(item => item["@type"] === "Article" && item.url === url && item.dateModified) ||
        !body.includes("<article") || !schemas.some(item => item["@type"] === "BreadcrumbList") ||
        (pathname.startsWith("/blog/") && (!body.includes("<details") ||
        !schemas.some(item => item["@type"] === "FAQPage" && item.mainEntity.length > 0)))) {
      throw new Error("Incomplete article " + url);
    }
  }
}
