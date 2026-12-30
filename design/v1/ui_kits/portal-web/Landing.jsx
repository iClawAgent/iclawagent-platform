// iClawAgent — Responsive Landing Page with theme support

const HUE = 40;

function LandingNav({ onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  // Lock scroll when drawer open
  React.useEffect(() => {
    if (drawerOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = prev; };
    }
  }, [drawerOpen]);

  const links = ["Features", "Docs"];

  return (
    <>
      <nav style={{
        position: "sticky", top: 0, zIndex: 40,
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: isMobile ? "14px 20px" : "18px 48px",
        background: t.navBg, backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
        borderBottom: `1px solid ${t.navBorder}`,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <ClawLogo size={isMobile ? 26 : 28} hue={HUE}/>
          <span style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 18 : 20, fontWeight: 500, letterSpacing: "-0.02em", color: t.text }}>iClawAgent</span>
        </div>

        {!isMobile && (
          <div style={{ display: "flex", alignItems: "center", gap: 28, fontFamily: "var(--ff-sans)", fontSize: 14 }}>
            {links.map(l => <a key={l} href="#" style={{ color: t.textSub, textDecoration: "none" }}>{l}</a>)}
            <ThemeToggle/>
            <button onClick={() => onNavigate("setup")} style={{ padding: "8px 18px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 999, fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 500, cursor: "pointer" }}>Get started →</button>
          </div>
        )}

        {isMobile && (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ThemeToggle size={40}/>
            <button onClick={() => setDrawerOpen(true)} aria-label="Open menu" style={{ width: 44, height: 44, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "transparent", border: `1px solid ${t.cardBorder}`, borderRadius: 12, color: t.text, cursor: "pointer" }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
            </button>
          </div>
        )}
      </nav>

      {/* Mobile drawer */}
      {isMobile && (
        <>
          <div onClick={() => setDrawerOpen(false)} style={{
            position: "fixed", inset: 0, background: t.overlayScrim, zIndex: 90,
            opacity: drawerOpen ? 1 : 0, pointerEvents: drawerOpen ? "auto" : "none",
            transition: "opacity 0.25s",
          }}/>
          <aside style={{
            position: "fixed", top: 0, left: 0, bottom: 0, width: "82vw", maxWidth: 320,
            background: t.bg, borderRight: `1px solid ${t.cardBorder}`,
            zIndex: 91, padding: "18px 20px",
            transform: drawerOpen ? "translateX(0)" : "translateX(-100%)",
            transition: "transform 0.28s ease",
            display: "flex", flexDirection: "column", gap: 14,
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <ClawLogo size={26} hue={HUE}/>
                <span style={{ fontFamily: "var(--ff-display)", fontSize: 18, fontWeight: 500, color: t.text }}>iClawAgent</span>
              </div>
              <button onClick={() => setDrawerOpen(false)} aria-label="Close menu" style={{ width: 40, height: 40, background: "transparent", border: "none", color: t.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <div style={{ height: 1, background: t.cardBorder, marginBottom: 6 }}/>
            {links.map(l => (
              <a key={l} href="#" onClick={() => setDrawerOpen(false)} style={{ padding: "12px 6px", fontFamily: "var(--ff-sans)", fontSize: 16, fontWeight: 500, color: t.text, textDecoration: "none", borderRadius: 10, minHeight: 44, display: "flex", alignItems: "center" }}>{l}</a>
            ))}
            <button onClick={() => { setDrawerOpen(false); onNavigate("setup"); }} style={{ marginTop: "auto", padding: "14px 18px", minHeight: 48, background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 12, fontFamily: "var(--ff-sans)", fontSize: 15, fontWeight: 500, cursor: "pointer" }}>Get started →</button>
          </aside>
        </>
      )}
    </>
  );
}

function Hero({ onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const heroBg = theme === "dark"
    ? `radial-gradient(ellipse at 20% 20%, oklch(0.28 0.08 ${HUE}) 0%, transparent 55%), radial-gradient(ellipse at 80% 80%, oklch(0.22 0.08 ${HUE + 20}) 0%, transparent 50%), linear-gradient(180deg, ${t.bgAlt} 0%, ${t.bg} 100%)`
    : `radial-gradient(ellipse at 20% 20%, oklch(0.92 0.07 ${HUE}) 0%, transparent 55%), radial-gradient(ellipse at 80% 80%, oklch(0.94 0.05 ${HUE + 20}) 0%, transparent 50%), linear-gradient(180deg, ${t.bgAlt} 0%, ${t.bg} 100%)`;

  // Mobile: lobster smaller and beside headline (per spec)
  const lobsterSize = isMobile ? 120 : 280;

  return (
    <section style={{ position: "relative", padding: isMobile ? "32px 20px 56px" : "64px 48px 88px", overflow: "hidden" }}>
      <div style={{ position: "absolute", inset: 0, background: heroBg }}/>
      {!isMobile && <LobsterCloudScene hue={HUE} density="medium" dark={theme === "dark"}/>}
      <div style={{
        position: "relative", maxWidth: 1100, margin: "0 auto",
        display: "grid",
        gridTemplateColumns: isMobile ? "1fr" : "1.1fr 1fr",
        gap: isMobile ? 24 : 40,
        alignItems: "center",
        minHeight: isMobile ? "auto" : 460,
      }}>
        {/* Mobile: headline + small lobster side-by-side at the top */}
        {isMobile && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 16, marginBottom: 4 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", background: theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.04)", border: `1px solid oklch(0.78 0.10 ${HUE})`, borderRadius: 999, fontFamily: "var(--ff-mono)", fontSize: 9, fontWeight: 500, color: `oklch(${theme === "dark" ? "0.75" : "0.45"} 0.15 ${HUE})`, letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 14 }}>
                <span style={{ width: 5, height: 5, borderRadius: 99, background: `oklch(0.65 0.18 ${HUE})` }}/>
                Beta
              </div>
              <h1 style={{ fontFamily: "var(--ff-display)", fontSize: "clamp(30px, 8vw, 42px)", lineHeight: 1.05, letterSpacing: "-0.03em", fontWeight: 400, color: t.text, margin: 0 }}>
                Your own AI,{" "}
                <em style={{ color: `oklch(${theme === "dark" ? "0.72" : "0.56"} 0.17 ${HUE})`, fontStyle: "italic" }}>swimming in your own cloud</em>.
              </h1>
            </div>
            <div style={{
              flexShrink: 0, marginTop: 6,
              animation: "lobsterHeroBob 5s ease-in-out infinite",
              filter: `drop-shadow(0 6px 12px oklch(0.55 0.17 ${HUE} / 0.25))`,
            }}>
              <Lobster size={lobsterSize} hue={HUE} tilt={-4}/>
            </div>
          </div>
        )}

        <div>
          {!isMobile && (
            <>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 14px", background: theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.04)", border: `1px solid oklch(0.78 0.08 ${HUE})`, borderRadius: 999, fontFamily: "var(--ff-mono)", fontSize: 11, fontWeight: 500, color: `oklch(${theme === "dark" ? "0.75" : "0.45"} 0.15 ${HUE})`, letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 22 }}>
                <span style={{ width: 6, height: 6, borderRadius: 99, background: `oklch(0.65 0.18 ${HUE})` }}/>
                Now in beta · Your own AI, your own rules
              </div>
              <h1 style={{ fontFamily: "var(--ff-display)", fontSize: "clamp(40px, 5.5vw, 70px)", lineHeight: 1.02, letterSpacing: "-0.035em", fontWeight: 400, color: t.text, margin: 0 }}>
                Your own AI,{" "}
                <em style={{ color: `oklch(${theme === "dark" ? "0.72" : "0.56"} 0.17 ${HUE})`, fontStyle: "italic" }}>swimming in your own cloud</em>.
              </h1>
            </>
          )}
          <p style={{ fontFamily: "var(--ff-sans)", fontSize: isMobile ? 15 : 18, lineHeight: 1.55, color: t.textSub, marginTop: isMobile ? 8 : 20, maxWidth: 500 }}>
            An internal platform that hosts a private AI agent for each member of your organisation — in <em>its own</em> container, running round-the-clock, on <em>your</em> model choice.
          </p>
          <div style={{ display: "flex", gap: 10, marginTop: isMobile ? 22 : 32, alignItems: "center", flexWrap: "wrap" }}>
            <button onClick={() => onNavigate("setup")} style={{ padding: isMobile ? "14px 22px" : "13px 24px", minHeight: 48, background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 12, fontFamily: "var(--ff-sans)", fontSize: 15, fontWeight: 500, cursor: "pointer", boxShadow: `0 10px 30px oklch(0.55 0.17 ${HUE} / 0.30)` }}>Get started</button>
            <a href="#" style={{ padding: isMobile ? "14px 20px" : "13px 22px", minHeight: 48, display: "inline-flex", alignItems: "center", background: theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.04)", color: t.text, border: `1px solid ${t.cardBorder}`, borderRadius: 12, fontFamily: "var(--ff-sans)", fontSize: 15, fontWeight: 500, cursor: "pointer", textDecoration: "none", boxSizing: "border-box" }}>See how it works</a>
          </div>
          <div style={{ marginTop: isMobile ? 32 : 48, display: "flex", gap: isMobile ? 10 : 18, alignItems: "center", flexWrap: "wrap", fontFamily: "var(--ff-mono)", fontSize: isMobile ? 10 : 11, color: t.textMuted, letterSpacing: "0.08em" }}>
            <span>POWERED BY</span>
            {["OPENAI","GEMINI","ANTHROPIC","xAI"].map((n,i,a) => (
              <React.Fragment key={n}>
                <span style={{ color: t.text, fontWeight: 600 }}>{n}</span>
                {i < a.length - 1 && <span style={{ color: t.textFaint }}>·</span>}
              </React.Fragment>
            ))}
          </div>
        </div>

        {!isMobile && (
          <div style={{ position: "relative", height: 420, display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 20 }}>
            <div style={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", zIndex: 1 }}>
              <Cloud width={340} opacity={1} fill={theme === "dark" ? "#5a5a6a" : "#ffffff"}/>
            </div>
            <div style={{ position: "relative", zIndex: 2, marginBottom: -24, animation: "lobsterHeroBob 5s ease-in-out infinite", filter: `drop-shadow(0 10px 18px oklch(0.55 0.17 ${HUE} / 0.22))` }}>
              <Lobster size={280} hue={HUE} tilt={-4}/>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Features() {
  const { t, theme } = useTheme();
  const { isMobile, width } = useViewport();
  const cols = isMobile ? 1 : (width <= 1024 ? 2 : 4);

  const features = [
    { eyebrow: "Private", title: "Your very own instance", body: "Every member gets an isolated container. Your chat logs, keys, and memory never touch another user's workspace.", iconHue: HUE },
    { eyebrow: "Always-on", title: "Awake while you sleep", body: "A long-running agent that remembers context across sessions and handles tasks asynchronously.", iconHue: HUE + 40 },
    { eyebrow: "Flexible", title: "Any model, any time", body: "Gemini 2.0 Flash, GPT-4o, Claude — bring your key or use ours. Switch providers without losing your setup.", iconHue: HUE - 20 },
    { eyebrow: "Ready in 90s", title: "OpenClaw in three taps", body: "Pick a model, link a chat app, provision a workspace. The whole setup fits on a postcard.", iconHue: HUE + 20 },
  ];
  return (
    <section id="features" style={{ padding: isMobile ? "56px 20px" : "80px 48px", background: t.bg }}>
      <div style={{ maxWidth: 1100, margin: "0 auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1.2fr", gap: isMobile ? 16 : 56, marginBottom: isMobile ? 32 : 52, alignItems: "end" }}>
          <div>
            <div style={{ fontFamily: "var(--ff-mono)", fontSize: 11, letterSpacing: "0.18em", color: `oklch(${theme === "dark" ? "0.65" : "0.50"} 0.15 ${HUE})`, textTransform: "uppercase", marginBottom: 14 }}>What you get</div>
            <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 34 : 46, lineHeight: 1.05, letterSpacing: "-0.03em", fontWeight: 400, color: t.text, margin: 0 }}>
              An agent that actually feels <em style={{ color: `oklch(${theme === "dark" ? "0.72" : "0.56"} 0.17 ${HUE})` }}>yours</em>.
            </h2>
          </div>
          <p style={{ fontFamily: "var(--ff-sans)", fontSize: isMobile ? 15 : 17, lineHeight: 1.6, color: t.textSub, margin: 0, alignSelf: "center" }}>
            iClawAgent gives every member the whole lobster — a private workspace, a choice of brains, and their own controls.
          </p>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 16 }}>
          {features.map((f, i) => (
            <div key={f.title} style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: 20, padding: "24px 20px 28px", position: "relative", overflow: "hidden", minHeight: 240, display: "flex", flexDirection: "column" }}>
              <div style={{ position: "absolute", top: -16, right: -16, opacity: 0.9 }}>
                <Lobster size={80} hue={f.iconHue} tilt={i % 2 ? 18 : -18}/>
              </div>
              <div style={{ fontFamily: "var(--ff-mono)", fontSize: 10, letterSpacing: "0.14em", color: `oklch(${theme === "dark" ? "0.65" : "0.50"} 0.15 ${f.iconHue})`, textTransform: "uppercase", marginBottom: 70 }}>{f.eyebrow}</div>
              <h3 style={{ fontFamily: "var(--ff-display)", fontSize: 20, lineHeight: 1.2, letterSpacing: "-0.02em", fontWeight: 500, color: t.text, margin: "0 0 8px" }}>{f.title}</h3>
              <p style={{ fontFamily: "var(--ff-sans)", fontSize: 13, lineHeight: 1.55, color: t.textSub, margin: 0 }}>{f.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const sectionBg = theme === "dark"
    ? `linear-gradient(180deg, oklch(0.22 0.08 ${HUE}) 0%, oklch(0.20 0.06 ${HUE + 10}) 100%)`
    : `linear-gradient(180deg, oklch(0.94 0.06 ${HUE}) 0%, oklch(0.92 0.05 ${HUE + 10}) 100%)`;
  const steps = [
    { n: "01", title: "Pick your AI", body: "Use our starter Gemini key, bring your own OpenAI/Anthropic key, or verify via OpenAI device code." },
    { n: "02", title: "Link a chat app", body: "Use our hosted bot for zero setup, or BYOB (bring your own bot) for full brand control." },
    { n: "03", title: "OpenClaw your workspace", body: "One tap provisions your private container on Zeabur or your preferred region. Ready in 90 seconds." },
  ];
  return (
    <section id="how-it-works" style={{ padding: isMobile ? "56px 20px" : "80px 48px", background: sectionBg, position: "relative", overflow: "hidden" }}>
      {!isMobile && <>
        <div style={{ position: "absolute", top: "20%", left: "4%", opacity: 0.35, animation: "lobsterDrift 9s ease-in-out infinite" }}>
          <Lobster size={90} hue={HUE + 15} tilt={-14}/>
        </div>
        <div style={{ position: "absolute", bottom: "10%", right: "5%", opacity: 0.35, animation: "lobsterDrift 8s ease-in-out infinite 2s" }}>
          <Lobster size={100} hue={HUE - 10} tilt={20}/>
        </div>
      </>}
      <div style={{ maxWidth: 1000, margin: "0 auto", position: "relative" }}>
        <div style={{ textAlign: "center", marginBottom: isMobile ? 28 : 48 }}>
          <div style={{ fontFamily: "var(--ff-mono)", fontSize: 11, letterSpacing: "0.18em", color: `oklch(${theme === "dark" ? "0.65" : "0.50"} 0.15 ${HUE})`, textTransform: "uppercase", marginBottom: 12 }}>How it works</div>
          <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 32 : 46, lineHeight: 1.05, letterSpacing: "-0.03em", fontWeight: 400, color: t.text, margin: 0 }}>
            Three steps. One claw. <em>Go.</em>
          </h2>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3, 1fr)", gap: isMobile ? 14 : 20 }}>
          {steps.map(s => (
            <div key={s.n} style={{ padding: "24px 22px", background: theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.55)", border: `1px solid ${t.cardBorder}`, borderRadius: 24, backdropFilter: "blur(8px)" }}>
              <div style={{ fontFamily: "var(--ff-display)", fontSize: 56, fontWeight: 300, color: `oklch(${theme === "dark" ? "0.42" : "0.66"} 0.10 ${HUE})`, lineHeight: 1, letterSpacing: "-0.05em" }}>{s.n}</div>
              <h3 style={{ fontFamily: "var(--ff-display)", fontSize: 22, fontWeight: 500, letterSpacing: "-0.02em", color: t.text, margin: "12px 0 8px" }}>{s.title}</h3>
              <p style={{ fontFamily: "var(--ff-sans)", fontSize: 14, lineHeight: 1.6, color: t.textSub, margin: 0 }}>{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function LandingFooter() {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const cols = [
    { h: "Product", l: ["Features","Providers","Changelog"] },
    { h: "Learn",   l: ["Docs","Quickstart","API reference","Blog"] },
    { h: "Company", l: ["About","Privacy","Terms","Contact"] },
  ];
  const fbg = theme === "dark" ? "#0e0d0b" : "#1c1917";
  const ftext = "#cbb9ae";
  return (
    <footer style={{ padding: isMobile ? "36px 20px 24px" : "40px 48px 28px", background: fbg, color: ftext }}>
      <div style={{ maxWidth: 1100, margin: "0 auto", display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "1.5fr 1fr 1fr 1fr", gap: isMobile ? 24 : 36, marginBottom: 32 }}>
        <div style={{ gridColumn: isMobile ? "1 / -1" : "auto" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10 }}>
            <ClawLogo size={26} hue={HUE}/>
            <span style={{ fontFamily: "var(--ff-display)", fontSize: 18, fontWeight: 500, color: "#fbf7f0", letterSpacing: "-0.02em" }}>iClawAgent</span>
          </div>
          <p style={{ fontFamily: "var(--ff-sans)", fontSize: 13, lineHeight: 1.6, maxWidth: 280, color: "#9a8a7e" }}>Private AI agents, one per member. Made with care by a very small team and their lobsters.</p>
        </div>
        {cols.map(col => (
          <div key={col.h}>
            <div style={{ fontFamily: "var(--ff-sans)", fontSize: 11, fontWeight: 600, color: "#fbf7f0", letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 12 }}>{col.h}</div>
            {col.l.map(li => <div key={li} style={{ fontFamily: "var(--ff-sans)", fontSize: 13, color: "#9a8a7e", padding: "5px 0", cursor: "pointer", minHeight: isMobile ? 32 : "auto" }}>{li}</div>)}
          </div>
        ))}
      </div>
      <div style={{ paddingTop: 20, borderTop: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: isMobile ? "column" : "row", gap: 8, justifyContent: "space-between", fontFamily: "var(--ff-mono)", fontSize: 11, color: "#7a6b60" }}>
        <span>© 2026 iClawAgent · hello@example.com</span>
        <span>v0.9.3 · made in orbit</span>
      </div>
    </footer>
  );
}

function Landing({ onNavigate }) {
  const { t } = useTheme();
  return (
    <div style={{ background: t.bg, color: t.text, minHeight: "100vh" }} data-screen-label="01 Landing">
      <LandingNav onNavigate={onNavigate}/>
      <Hero onNavigate={onNavigate}/>
      <Features/>
      <HowItWorks/>
      <LandingFooter/>
    </div>
  );
}

Object.assign(window, { Landing });
