import assert from "node:assert/strict";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { JOURNAL_SURFACE_SCRIPT, SURFACE_BOOT_SCRIPT } from "./landing";
import { guides } from "./guides";
import { movedPage, PUBLIC_HOME_MOVE } from "./public-move";

it("keeps all public pages on the new domain without copying auth parameters", () => {
  for (const path of ["/guides", ...Object.values(guides).map(g => g.path), "/terms", "/privacy", "/personal-data", "/open"]) {
    assert.equal(movedPage(path, "?yclid=42&token=private"), "https://feelbetween.app" + path + "/?yclid=42");
  }
  assert.equal(movedPage("/about", ""), "https://feelbetween.app/");
  assert.equal(movedPage("/sitemap.xml", ""), "https://feelbetween.app/sitemap.xml");
  for (const path of ["/", "/journal", "/subscribe", "/billing-return", "/reset", "/delete", "/api/max/webhook", "/guides/missing", "//other.test"]) {
    assert.equal(movedPage(path, ""), null);
  }
});

function visit(hash = "", search = "", stored = "", guest = "", lateHash = "") {
  const attrs = new Map<string, string>();
  const style = { textContent: "" };
  let destination = "";
  let ready = () => {};
  const context = {
    URL, URLSearchParams,
    location: { pathname: "/", hash, search, replace: (target: string) => { destination = target; } },
    sessionStorage: { getItem: () => stored },
    localStorage: { getItem: () => guest },
    document: {
      documentElement: {
        setAttribute: (key: string, value: string) => attrs.set(key, value),
        removeAttribute: (key: string) => attrs.delete(key),
        getAttribute: (key: string) => attrs.get(key),
        hasAttribute: (key: string) => attrs.has(key),
      },
      getElementById: () => style,
      addEventListener: (_event: string, f: () => void) => { ready = f; },
    },
  };
  for (const script of [SURFACE_BOOT_SCRIPT, JOURNAL_SURFACE_SCRIPT, PUBLIC_HOME_MOVE]) runInNewContext(script, context);
  if (lateHash) context.location.hash = lateHash;
  ready();
  return destination;
}

it("moves public visits, preserving campaign tags and known sections", () => {
  assert.equal(visit(), "https://feelbetween.app/");
  assert.equal(visit("#offer", "?utm_source=test&campaign_id=1&token=private"), "https://feelbetween.app/?utm_source=test&campaign_id=1#offer");
  assert.equal(visit("#private", "?redirect=https://other.test"), "https://feelbetween.app/");
});

it("keeps Telegram, MAX, account links and guest diaries on the old origin", () => {
  for (const hash of ["#tgWebAppData=test", "#WebAppData=test", "#tgWebAppVersion=8"]) {
    assert.equal(visit(hash), "");
    assert.equal(visit("", "", "", "", hash), "");
  }
  for (const search of ["?start=1", "?login=1", "?tab=week", "?tab=sessions", "?tab=subscribe", "?tgWebAppData=test"]) {
    assert.equal(visit("", search), "");
  }
  assert.equal(visit("", "", '{"tgWebAppData":"test"}'), "");
  assert.equal(visit("", "", "", '{"introductions":[{}]}'), "");
});
