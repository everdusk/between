import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { SbpSign } from "@/components/sbp-logo";
import { formattedPrice, telegramPrices } from "@/lib/telegram-prices";

// Both messengers attach one image for all chat themes. Use the landing's daytime Dawn artwork.
const sky = "radial-gradient(ellipse at 3% 99%, #88b1c8, rgba(136,177,200,0) 50%), radial-gradient(ellipse at 100% 0%, #c3adc8, rgba(195,173,200,0) 52%), linear-gradient(130deg, #c9cfe3, #e1ccda 50%, #f5cabc)";
const horizon = "radial-gradient(ellipse at 47% 30%, #ffe4a9, #ffd1af 32%, rgba(255,209,175,0) 66%), linear-gradient(115deg,#9bbdd4,#f3c2b6 48%,#d1b0c8)";
const sun = "radial-gradient(ellipse at 9% 22%, #bcc5dc, rgba(188,197,220,0) 48%), radial-gradient(ellipse at 83% 65%, #f68071, #f7aaa3 37%, rgba(247,170,163,0) 67%), linear-gradient(145deg,#d8bfd3 12%,#ebb4bd 62%,#ffdf9e 92%)";
const priceCell = { display: "flex", alignItems: "center", justifyContent: "flex-end", width: 275 } as const;

export async function paywallImage(channel: "telegram" | "max") {
  const starsVisible = channel === "telegram";
  const [font, mark] = await Promise.all([
    readFile(join(process.cwd(), "public/fonts/Manrope-SemiBold.ttf")),
    readFile(join(process.cwd(), "public/between-raccoon-mark.svg")),
  ]);
  return new ImageResponse(
    <div style={{
      width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "Manrope",
      color: "#2c293d", padding: "0 52px", backgroundColor: "#c9c4d5", backgroundImage: sky,
    }}>
      <div style={{ position: "absolute", bottom: -368, left: 86, width: 940, height: 760,
        borderRadius: "50%", transform: "rotate(-15deg)", backgroundImage: horizon }}/>
      <div style={{ position: "absolute", right: -74, top: 210, width: 556, height: 654,
        borderRadius: "50%", transform: "rotate(24deg)", backgroundImage: sun }}/>
      <div style={{ display: "flex", alignItems: "center", height: 176, padding: "0 18px", fontSize: 72, letterSpacing: -3 }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse uses embedded SVG */}
        <img alt="" src={`data:image/svg+xml;base64,${mark.toString("base64")}`} width={75} height={82} style={{ marginRight: 15 }}/>
        Between
        <span style={{ marginLeft: "auto", backgroundImage: "linear-gradient(105deg,#bf2374,#cc342d)", backgroundClip: "text", color: "transparent", fontSize: 58, letterSpacing: -2 }}>Премиум</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", padding: "0 48px 12px",
        border: "3px solid rgba(255,255,255,.55)", borderRadius: 64,
        backgroundImage: "linear-gradient(138deg,rgba(255,248,250,.63),rgba(255,248,250,.44))",
        boxShadow: "0 20px 46px -18px rgba(70,60,93,.22)" }}>
        <div style={{ display: "flex", alignItems: "center", height: 118, color: "#4d485e", fontSize: 43 }}>
          <span style={{ flexGrow: 1 }}>Срок</span>
          {starsVisible && <div style={priceCell}>
            <svg width="48" height="48" viewBox="0 0 48 48" style={{ marginRight: 12 }}>
              <path d="M24 5 30 18 45 20 34 30 37 44 24 37 11 44 14 30 3 20 18 18Z" stroke="#f4a91d" strokeWidth="4" strokeLinejoin="round" fill="#ffc638"/>
            </svg>
            Stars
          </div>}
          <div style={priceCell}><SbpSign size={52} /> <span style={{ marginLeft: 12 }}>СБП</span></div>
        </div>
        {telegramPrices().map(({ plan, title, rub, stars, off }) => {
          const year = plan === "year";
          const tone = year ? "#f3ca49" : "#47bfa9";
          return <div key={plan} style={{ display: "flex", alignItems: "center", height: 132, fontSize: 56,
            letterSpacing: -1, borderTop: "2px solid rgba(76,62,95,.21)" }}>
            <div style={{ display: "flex", alignItems: "center", flexGrow: 1 }}>
              {title}
              {off > 0 && <span style={{
                marginLeft: 21, fontSize: 36, padding: "6px 21px", borderRadius: 60, color: "#2c293d",
                backgroundImage: `linear-gradient(135deg,${year ? "#ffed9a" : "#abeadf"},${tone})`,
                boxShadow: `0 2px 25px -3px ${tone}`,
              }}>{`–${off}%`}</span>}
            </div>
            {starsVisible && <span style={priceCell}>{formattedPrice(stars)}</span>}
            <span style={priceCell}>{formattedPrice(rub) + " ₽"}</span>
          </div>;
        })}
      </div>
    </div>,
    { width: starsVisible ? 1152 : 960, height: 762, fonts: [{ name: "Manrope", data: font }] },
  );
}
