// Bank of Russia, 18.12.2026. Fixed for this landing preview, independent of checkout.
const usdToRub = 83.2852;
export const weeklyUsd = 5;
const monthlyUsd = 15;
export const rubles = (usd: number) => Math.round(usd * usdToRub).toLocaleString("ru-RU") + " ₽";

export const rates = [
  { ru: "Неделя", en: "Week", usd: weeklyUsd, days: 7 },
  { ru: "Месяц", en: "Month", usd: monthlyUsd, days: 30 },
  { ru: "Год", en: "Year", usd: 70, days: 365 },
].map(({ ru, en, usd, days }) => {
  const perWeek = usd * 7 / days;
  return {
    ru, en,
    price: Math.round(usd * usdToRub),
    total: rubles(usd),
    weekly: rubles(perWeek),
    discount: Math.round(100 * (1 - perWeek / weeklyUsd)),
  };
});
