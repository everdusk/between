import { guideIndex, guides } from "./guides";
import { LANDING_ORIGIN } from "./landing-seo";

const pages = new Set([
  "/open", "/terms", "/privacy", "/personal-data", guideIndex.path,
  ...Object.values(guides).map(guide => guide.path),
]);

// Also embedded in the home document. Never forward a launch payload or login token.
export function campaignQuery(search: string) {
  const query = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(search)) {
    if (/^(utm_[a-z0-9_]+|yclid|gclid|campaign_id|gbid|ad_id|ref)$/i.test(key)) query.append(key, value);
  }
  return query.toString();
}

export function movedPage(path: string, search: string) {
  if (path === "/sitemap.xml") return LANDING_ORIGIN + path;
  if (path !== "/about" && !pages.has(path)) return null;
  const url = new URL(path === "/about" ? "/" : path + "/", LANDING_ORIGIN);
  url.search = campaignQuery(search);
  return url.href;
}

// "/" is also the web_app URL of existing Telegram buttons. The server cannot see
// the launch fragment. Wait for the surface scripts and recheck late launch data.
export const PUBLIC_HOME_MOVE = `if(location.pathname==="/" && document.documentElement.hasAttribute("data-landing-launch")){
  document.addEventListener("DOMContentLoaded",function(){
    if(document.documentElement.getAttribute("data-between")!=="web" || /(?:tg)?WebApp(?:Data|Platform|Version)=/.test(location.hash+location.search))return;
    var url=new URL(${JSON.stringify(LANDING_ORIGIN)});
    url.search=(${campaignQuery.toString()})(location.search);
    if(/^#(offer|faq|chat-demo|conversation|examples|stories)$/.test(location.hash))url.hash=location.hash;
    location.replace(url.href);
  },{once:true});
}`;
