import type { MetadataRoute } from "next";
import { LANDING_ORIGIN } from "@/lib/landing-seo";
import { blogIndex, guideIndex, guides, guideUpdated, type GuideTopic } from "@/lib/guides";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...["/", "/about/", blogIndex.path, guideIndex.path].map(path => ({
      url: LANDING_ORIGIN + path, lastModified: "2026-12-28",
    })),
    ...(Object.keys(guides) as GuideTopic[]).map(key => ({
      url: LANDING_ORIGIN + guides[key].path, lastModified: guideUpdated(key),
    })),
  ];
}
