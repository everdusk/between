import { LandingPage } from "@/components/landing-page";
import { landingJsonLd } from "@/lib/landing-seo";

import { landingQrSvg } from "@/lib/landing-qr";
import { LANDING_OPEN_URL } from "@/lib/landing";

export default async function AboutLanding() {
  const qrSvg = await landingQrSvg(LANDING_OPEN_URL);
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: landingJsonLd() }} />
    <LandingPage qrSvg={qrSvg} />
  </>;
}
