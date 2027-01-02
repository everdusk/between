import { actorFromRequest } from "@/lib/account-actor";
import { isReviewOwner } from "@/lib/review-owner";
import { getRedis } from "@/lib/redis";
import { collectAudience, readFilters, summarize } from "@/lib/audience-report";
import { audienceCsv, audiencePage, page } from "@/lib/audience-view";

const headers = {
  "Content-Type":"text/html; charset=utf-8",
  "Cache-Control":"private, no-store, max-age=0",
  "X-Robots-Tag":"noindex, nofollow, noarchive",
  "Referrer-Policy":"same-origin",
  "X-Content-Type-Options":"nosniff",
  "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};
function fail(message: string, status: number) {
  return new Response(page("<section>"+message+"</section>"), { headers, status });
}
async function report(req: Request) {
  try {
    if (req.method === "POST" && (req.headers.get("origin") !== new URL(req.url).origin ||
      !req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(req.headers.get("content-length")) > 4096)) return fail("Запрос отклонён.",403);
    const actor = await actorFromRequest(req);
    if (!actor) return fail('Для отчёта <a href="/?login=1" target="_blank" rel="noopener">войдите через Telegram</a> в аккаунт владелицы и обновите страницу.',401);
    if (actor.messenger === "max" || !await isReviewOwner(actor)) return fail("Отчёт доступен только владелице.",403);
    const redis = getRedis();
    if (!redis) return fail("Хранилище недоступно.",503);
    const params = new URLSearchParams(req.method === "POST" ? await req.text() : "");
    const filters = readFilters(params);
    const summary = summarize(await collectAudience(redis,filters),filters);
    if (params.get("download") === "csv") return new Response(audienceCsv(summary),{ headers:{
      ...headers, "Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="between-audience.csv"',
    }});
    return new Response(audiencePage(filters,summary),{ headers });
  } catch {
    return fail("Не удалось получить статистику. Попробуйте обновить страницу позже.",503);
  }
}
export const GET = report;
export const POST = report;
