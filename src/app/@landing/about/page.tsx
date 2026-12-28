import { LANDING_ORIGIN } from "@/lib/landing-seo";

/** Fallback for browsers without JS. The other slot still serves launched journals. */
export default function MovedLanding() {
  return <main className="between-landing m-auto p-6 text-center">
    <a className="underline underline-offset-4" href={LANDING_ORIGIN + "/"} rel="noreferrer">
      Открыть Between на feelbetween.app
    </a>
  </main>;
}
