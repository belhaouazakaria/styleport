/**
 * The SayTwist social card. One component feeds the dynamic /opengraph-image
 * route, the Twitter card and the static public/og-image.png fallback, so all
 * three always match. Satori supports flexbox only, so everything here is flex.
 */
const COLORS = { ink: "#0F172A", teal: "#14B8A6", tealLight: "#5EEAD4", coral: "#FF7A59", amber: "#F59E0B", sky: "#60C5F7", paper: "#FFF9F4" };

const STYLES: Array<{ label: string; color: string }> = [
  { label: "Shakespearean", color: COLORS.amber },
  { label: "Gen Z", color: COLORS.coral },
  { label: "Pirate", color: COLORS.sky },
  { label: "Fancy", color: COLORS.tealLight },
  { label: "Emoji", color: COLORS.amber },
];

function Bubble({ text, tone }: { text: string; tone: "plain" | "twisted" }) {
  const twisted = tone === "twisted";
  return (
    <div
      style={{
        display: "flex",
        maxWidth: 420,
        padding: "22px 28px",
        borderRadius: 30,
        borderBottomLeftRadius: twisted ? 30 : 8,
        borderBottomRightRadius: twisted ? 8 : 30,
        background: twisted ? COLORS.teal : "white",
        color: twisted ? "white" : COLORS.ink,
        fontSize: 30,
        fontWeight: 700,
        lineHeight: 1.25,
        boxShadow: "0 14px 30px rgba(0,0,0,0.25)",
      }}
    >
      {text}
    </div>
  );
}

export function SayTwistOgCard() {
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", background: COLORS.ink, color: "white", fontFamily: "sans-serif", position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: -140, right: -120, width: 460, height: 460, borderRadius: 460, background: COLORS.coral, opacity: 0.9, display: "flex" }} />
      <div style={{ position: "absolute", bottom: -230, left: 640, width: 380, height: 380, borderRadius: 380, background: COLORS.amber, opacity: 0.85, display: "flex" }} />
      <div style={{ position: "absolute", top: 300, right: 40, width: 200, height: 200, borderRadius: 200, background: COLORS.sky, opacity: 0.85, display: "flex" }} />

      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 700, padding: "64px 0 64px 72px", position: "relative" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ width: 64, height: 64, borderRadius: 18, background: COLORS.teal, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 40, fontWeight: 800 }}>S</div>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 800, letterSpacing: -1 }}>
            Say<span style={{ color: COLORS.tealLight }}>Twist</span>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 76, fontWeight: 800, lineHeight: 1.02, letterSpacing: -3 }}>Give your words</div>
          <div style={{ display: "flex", fontSize: 76, fontWeight: 800, lineHeight: 1.02, letterSpacing: -3, color: COLORS.tealLight }}>a different twist.</div>
          <div style={{ display: "flex", marginTop: 22, fontSize: 28, color: "rgba(255,255,255,0.78)", maxWidth: 600 }}>
            Free AI translators for any style, tone or voice.
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, maxWidth: 620 }}>
          {STYLES.map((item) => (
            <div key={item.label} style={{ display: "flex", padding: "7px 16px", borderRadius: 999, background: "rgba(255,255,255,0.1)", border: `2px solid ${item.color}`, fontSize: 21, fontWeight: 700 }}>
              {item.label}
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 22, flex: 1, padding: "0 56px 0 20px", position: "relative", alignItems: "flex-start" }}>
        <Bubble tone="plain" text="hey can u send me the file?" />
        <div style={{ display: "flex", alignSelf: "center", fontSize: 44, color: COLORS.tealLight, fontWeight: 800 }}>↓</div>
        <div style={{ display: "flex", alignSelf: "flex-end" }}>
          <Bubble tone="twisted" text="Wouldst thou send unto me the scroll?" />
        </div>
      </div>
    </div>
  );
}
