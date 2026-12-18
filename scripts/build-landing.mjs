// Timeweb Cloud static build. Only public pages are routed in this Next project.
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const site = "build/landing";
const app = join(site, "src/app");
mkdirSync(app, { recursive: true });

for (const name of [
  "@landing", "about", "open", "terms", "privacy", "personal-data", "guides",
  "layout.tsx", "globals.css", "dawn.css", "controls.css", "robots.ts", "sitemap.ts",
  "favicon.ico", "icon.png", "apple-icon.png",
]) {
  cpSync(join("src/app", name), join(app, name), { recursive: true });
}
for (const file of ["robots.ts", "sitemap.ts"]) {
  appendFileSync(join(app, file), '\nexport const dynamic = "force-static";\n');
}
// The public home renders the @landing slot with no WebApp behind it.
copyFileSync(join(app, "about/page.tsx"), join(app, "page.tsx"));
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

// Fail the deploy if the landing or its QR destination depends on backend redirects.
for (const page of ["index.html", "open/index.html"]) {
  const html = readFileSync(join(site, "out", page), "utf8");
  if (!html.includes('href="https://t.me/') || !html.includes('href="https://max.ru/') ||
      html.includes('href="/go/')) throw new Error("Missing direct messenger links in " + page);
}
