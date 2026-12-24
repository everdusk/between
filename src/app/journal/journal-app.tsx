"use client";

import { useRouter } from "next/navigation";
import { WebWorkspace } from "@/components/web-workspace";
import { TestSubscription } from "@/components/test-subscription";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { TherapyApp } from "@/components/therapy-app";
import { WeekPriceProvider } from "@/components/week-prices";
import { holdAppSurface } from "@/lib/landing";
import "./theme.css";

export function JournalApp({ starPrice, rubPrice }: { starPrice: number; rubPrice: number }) {
  const router = useRouter();
  const demo = useSyncExternalStore(() => () => {},
    () => document.cookie.split("; ").includes("between_demo_25=unlink"), () => false);
  useLayoutEffect(() => {
    holdAppSurface();
    document.documentElement.setAttribute("data-journal", "web");
    if (!document.documentElement.hasAttribute("data-telegram-launch")) {
      let scheme = "night";
      try {
        const saved = localStorage.getItem("between:scheme");
        if (saved === "day" || saved === "night") scheme = saved;
      } catch {
        /* private mode */
      }
      document.documentElement.setAttribute("data-scheme", scheme);
    }
    return () => {
      document.documentElement.removeAttribute("data-journal");
      document.documentElement.removeAttribute("data-scheme");
    };
  }, []);
  return (
    <WeekPriceProvider starPrice={starPrice} rubPrice={rubPrice}>
      {demo ? <WebWorkspace inMessenger={false} personal={false} section="account" accountOnly
        onSection={section => { if (section !== "account") router.push("/?tab=" + section); }}
        blocked={null} headerTools={null}
        footer={<footer className="text-center text-xs text-muted-foreground"><a href="/terms">Публичная оферта</a> · <a href="/privacy">Политика конфиденциальности</a></footer>}
        pages={{ week: null, journal: null, reflection: null, topics: null,
          account: <div className="account-settings space-y-4">
            <div className="glass space-y-3 rounded-3xl p-5 sm:p-6">
              <TestSubscription demo telegram={false} init="">{null}</TestSubscription>
            </div>
          </div> }}
      /> : <TherapyApp />}
    </WeekPriceProvider>
  );
}
