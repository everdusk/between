import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOCALES } from "./i18n";
import { isLegalPath, isQuietPath } from "./landing";
import { LEGAL_EMAIL, LEGAL_INN, LEGAL_NAME, legalDocument, legalMetadata } from "./legal";
import { translate } from "./messages";

describe("legal documents", () => {
  it("uses the current operator and messenger scope in every public document", () => {
    for (const kind of ["terms", "privacy", "personal-data"] as const) {
      assert.equal(legalMetadata(kind, "").alternates?.canonical, `https://feelbetween.app/${kind}`);
      for (const { id } of LOCALES) {
        const doc = legalDocument(kind, id);
        const text = JSON.stringify(doc);
        assert.ok(text.includes(LEGAL_NAME) && text.includes(LEGAL_INN));
        assert.ok(text.includes(LEGAL_EMAIL) && text.includes("Telegram") && text.includes("MAX"));
        assert.match(text, id === "en" ? /Individual entrepreneur/ : /ИП Ляторовская/);
        assert.match(text, id === "en" ? /AI/ : /ИИ/);
        assert.match(text, id === "en" ? /journal/ : /дневник/);
        assert.doesNotMatch(text, /самозанят|веб-верси|self-employed|www\.between-journal\.ru|\{(?:email|domain|attribution)\}/i);
        assert.ok(doc.sections.every(({ heading }, i) => heading.startsWith(`${i + 1}. `)));
      }
    }
  });

  it("explains the bot, payment and deletion separately from processing consent", () => {
    const terms = JSON.stringify(legalDocument("terms", "ru"));
    assert.match(terms, /публичная оферта/);
    assert.match(terms, /Telegram Stars/);
    assert.match(terms, /автопродлен/);
    assert.match(terms, /Удалить мои данные/);
    const privacy = JSON.stringify(legalDocument("privacy", "ru"));
    for (const term of ["152-ФЗ", "Роскомнадзор", "AI Tunnel", "память", "Вебвизор", "between_acquisition", "10 дней"]) {
      assert.ok(privacy.includes(term), term);
    }
    const consent = JSON.stringify(legalDocument("personal-data", "ru"));
    assert.match(consent, /отдельного подтверждения/);
    assert.match(consent, /отозвать согласие/);
    assert.match(consent, /внешняя модель/);
  });

  it("keeps the payment support message separate from the legal documents", () => {
    for (const { id } of LOCALES) {
      const support = translate(id, "botPaySupport");
      assert.equal(support.includes("between-journal.ru"), false, id);
      assert.equal(support.includes(LEGAL_INN), false, id);
    }
  });

  it("recognizes the public paths", () => {
    assert.equal(isLegalPath("/personal-data/"), true);
    assert.equal(isQuietPath("/personal-data"), true);
    assert.equal(isLegalPath("/terms/"), true);
    assert.equal(isLegalPath("/privacy"), true);
    assert.equal(isLegalPath("/journal"), false);
    assert.equal(isQuietPath("/reset"), true);
    assert.equal(isQuietPath("/delete"), true);
    assert.equal(isQuietPath("/open"), true);
    assert.equal(isQuietPath("/subscribe"), true);
    assert.equal(isLegalPath("/delete"), false);
    assert.equal(isQuietPath("/journal"), false);
  });
});
