"use client";

import { useEffect, useState, type AnchorHTMLAttributes } from "react";
import { acquisitionRef, messengerStartUrl, type AcquisitionMessenger } from "@/lib/acquisition";
import { YANDEX_METRIKA_ID } from "@/lib/landing";

type Prepared = { ref: string | null; qr?: string | null };
let prepared: Promise<Prepared> | null = null;
const standalone = process.env.NEXT_PUBLIC_STATIC_LANDING === "1";
const endpoint = standalone ? "https://www.between-journal.ru/api/acquisition" : "/api/acquisition";

function clientId(): Promise<string | null> {
  return new Promise((resolve) => {
    const cookie = () => /(?:^|;\s*)_ym_uid=(\d{1,32})(?:;|$)/.exec(document.cookie)?.[1] ?? null;
    const timer = window.setTimeout(() => resolve(cookie()), 1200);
    const ym = (window as unknown as { ym?: (id: number, command: string, done: (id: string) => void) => void }).ym;
    if (!ym) { window.clearTimeout(timer); resolve(cookie()); return; }
    ym(YANDEX_METRIKA_ID, "getClientID", (id) => { window.clearTimeout(timer); resolve(id || cookie()); });
  });
}

function prepare(): Promise<Prepared> {
  if (!prepared) prepared = (async () => {
    const params = new URLSearchParams(window.location.search);
    const scanned = acquisitionRef(params.get("ref"));
    // QR opens an existing desktop visit, even if the phone blocks the API.
    if (standalone && scanned && !params.has("yclid") && /^\/open\/?$/.test(location.pathname)) {
      return { ref: scanned };
    }
    // Only numeric Direct dimensions. Do not copy search text, tracking URLs or custom UTM strings.
    const numeric = (...keys: string[]) => keys.map(k => params.get(k)).find(v => v && /^[1-9]\d{0,19}$/.test(v));
    const tags = {
      campaign: numeric("campaign_id", "campaign", "utm_campaign"),
      group: numeric("gbid", "adgroup_id"), ad: numeric("ad_id", "ad", "utm_content"),
      phrase: numeric("phrase_id", "phrase", "utm_term"),
    };
    const response = await fetch(endpoint, {
      credentials: "same-origin", referrerPolicy: "origin", signal: AbortSignal.timeout(4500),
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags, clientId: await clientId(), yclid: params.get("yclid"), ref: acquisitionRef(params.get("ref")) }),
    });
    if (!response.ok) return { ref: null };
    const body = await response.json() as Prepared;
    return { ref: acquisitionRef(body.ref), qr: typeof body.qr === "string" ? body.qr : null };
  })().catch(() => ({ ref: null }));
  return prepared;
}

export function useAcquisition(): Prepared {
  const [value, setValue] = useState<Prepared>({ ref: null });
  useEffect(() => {
    if (standalone && window.location.origin !== "https://feelbetween.app") return;
    let active = true;
    // The parallel landing slot can remain mounted behind a private journal.
    if (document.documentElement.getAttribute("data-between") === "app" || window.location.pathname.startsWith("/journal")) return;
    void prepare().then((result) => { if (active && result.ref) setValue(result); });
    return () => { active = false; };
  }, []);
  return value;
}

export function AcquisitionLink({ messenger, children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { messenger: AcquisitionMessenger }) {
  const { ref } = useAcquisition();
  return <a {...props} href={ref || process.env.NEXT_PUBLIC_STATIC_LANDING === "1" ? messengerStartUrl(messenger, ref) : `/go/${messenger}`}>{children}</a>;
}
