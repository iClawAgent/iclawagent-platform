// iClawAgent — Responsive Dashboard with theme support + mobile topbar

const HUE = 40;

function DashIcon({ name, size = 15, color }) {
  const ref = React.useRef();
  React.useEffect(() => {
    if (!ref.current || !window.lucide) return;
    const pascal = name.split("-").map(s => s.charAt(0).toUpperCase() + s.slice(1)).join("");
    const tuples = window.lucide[pascal];
    if (!Array.isArray(tuples)) { ref.current.innerHTML = ""; return; }
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("xmlns", ns);
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    tuples.forEach(([tag, attrs]) => {
      const el = document.createElementNS(ns, tag);
      Object.entries(attrs || {}).forEach(([k, v]) => el.setAttribute(k, v));
      svg.appendChild(el);
    });
    ref.current.innerHTML = "";
    ref.current.appendChild(svg);
  }, [name, size]);
  return <span ref={ref} style={{ display: "inline-flex", color: color || "currentColor" }}/>;
}

function StatCard({ title, value, sub, icon }) {
  const { t } = useTheme();
  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: 16, padding: "16px 18px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div style={{ fontFamily: "var(--ff-sans)", fontSize: 12, fontWeight: 500, color: t.textMuted }}>{title}</div>
        <DashIcon name={icon} color={t.textMuted}/>
      </div>
      <div style={{ fontFamily: "var(--ff-sans)", fontSize: 22, fontWeight: 700, color: t.text }}>{value}</div>
      {sub && <div style={{ fontFamily: "var(--ff-sans)", fontSize: 11, color: t.textMuted, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}

function InstanceRow({ id, provider, region, status }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const isRunning = status === "running";
  const btnBorder = theme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.10)";
  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: 14, padding: "14px 16px", display: "flex", flexDirection: isMobile ? "column" : "row", gap: isMobile ? 12 : 0, justifyContent: "space-between", alignItems: isMobile ? "stretch" : "center" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
        <div style={{ width: 32, height: 32, borderRadius: 10, background: theme === "dark" ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Lobster size={26} hue={HUE} tilt={-4}/>
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: "var(--ff-mono)", fontSize: 12, fontWeight: 600, color: t.text }}>{id}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--ff-mono)", fontSize: 10, textTransform: "uppercase", color: t.textMuted, border: `1px solid ${t.cardBorder}`, borderRadius: 4, padding: "1px 5px" }}>{provider}</span>
            <span style={{ fontFamily: "var(--ff-mono)", fontSize: 10, textTransform: "uppercase", color: t.textMuted }}>{region}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, background: isRunning ? "rgba(16,185,129,0.10)" : (theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)"), border: `1px solid ${isRunning ? "rgba(16,185,129,0.3)" : t.cardBorder}`, borderRadius: 999, padding: "2px 8px", fontSize: 10, fontWeight: 600, color: isRunning ? "rgb(5,150,105)" : t.textMuted }}>
              {isRunning && <span style={{ width: 6, height: 6, borderRadius: 99, background: "rgb(5,150,105)", animation: "pulseDot 2s ease-in-out infinite" }}/>}
              {status}
            </span>
          </div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, justifyContent: isMobile ? "flex-end" : "flex-start" }}>
        {isRunning ? (
          <button style={{ minHeight: isMobile ? 36 : "auto", padding: "6px 12px", background: "transparent", border: `1px solid ${btnBorder}`, borderRadius: 8, color: t.text, fontFamily: "var(--ff-sans)", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="3" width="18" height="18" rx="2"/></svg> Stop
          </button>
        ) : (
          <button style={{ minHeight: isMobile ? 36 : "auto", padding: "6px 12px", background: "transparent", border: `1px solid ${btnBorder}`, borderRadius: 8, color: t.text, fontFamily: "var(--ff-sans)", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 19,12 5,21"/></svg> Start
          </button>
        )}
        <button style={{ minHeight: isMobile ? 36 : "auto", padding: "6px 12px", background: "hsl(0,62.8%,40%)", border: "none", borderRadius: 8, color: "#fff", fontFamily: "var(--ff-sans)", fontSize: 12, cursor: "pointer" }}>Destroy</button>
      </div>
    </div>
  );
}

function SetupBanner({ onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  return (
    <div style={{ background: theme === "dark" ? "rgba(8,145,178,0.07)" : "rgba(8,145,178,0.06)", border: "1px solid rgba(8,145,178,0.22)", borderRadius: 20, padding: "18px 18px", display: "flex", flexDirection: isMobile ? "column" : "row", justifyContent: "space-between", alignItems: isMobile ? "stretch" : "flex-start", gap: 14 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
        <div style={{ width: 36, height: 36, borderRadius: 12, background: "rgba(8,145,178,0.15)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="oklch(0.70 0.12 200)" strokeWidth="2"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"/></svg>
        </div>
        <div>
          <div style={{ fontFamily: "var(--ff-sans)", fontSize: 15, fontWeight: 600, color: t.text, marginBottom: 4 }}>Finish guided setup</div>
          <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, color: t.textSub, lineHeight: 1.5, maxWidth: 460 }}>Your dashboard stays available, but the new setup lane is the fastest place to finish AI access, Telegram linking, and workspace readiness.</div>
        </div>
      </div>
      <button onClick={() => onNavigate("setup")} style={{ minHeight: 44, padding: "10px 18px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 10, fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: 500, cursor: "pointer", flexShrink: 0, alignSelf: isMobile ? "stretch" : "auto" }}>Open Setup →</button>
    </div>
  );
}

function DashboardTopbar({ onMenuClick, onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  if (!isMobile) {
    // Desktop: just a slim bar with theme toggle + brand mark on right
    return (
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, padding: "16px 32px 0" }}>
        <ThemeToggle/>
      </div>
    );
  }
  return (
    <div style={{
      position: "sticky", top: 0, zIndex: 30,
      display: "flex", justifyContent: "space-between", alignItems: "center",
      padding: "12px 16px",
      background: t.navBg, backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)",
      borderBottom: `1px solid ${t.cardBorder}`,
    }}>
      <button onClick={onMenuClick} aria-label="Open menu" style={{ width: 40, height: 40, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "transparent", border: `1px solid ${t.cardBorder}`, borderRadius: 10, color: t.text, cursor: "pointer" }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
      </button>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <ClawLogo size={24} hue={HUE}/>
        <span style={{ fontFamily: "var(--ff-display)", fontSize: 16, fontWeight: 500, color: t.text, letterSpacing: "-0.02em" }}>iClawAgent</span>
      </div>
      <ThemeToggle size={40}/>
    </div>
  );
}

function Dashboard({ onNavigate, onMobileMenuOpen }) {
  const { t, theme } = useTheme();
  const { isMobile, width } = useViewport();
  const statCols = isMobile ? 1 : (width <= 1024 ? 3 : 3);

  const instances = [
    { id: "a1b2c3d4", provider: "zeabur", region: "tencent-sv", status: "running" },
    { id: "e5f6a7b8", provider: "zeabur", region: "tokyo",      status: "stopped" },
  ];

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div style={{ flex: 1, background: t.bg, overflowY: "auto", display: "flex", flexDirection: "column" }} data-screen-label="03 Dashboard">
      <DashboardTopbar onMenuClick={onMobileMenuOpen} onNavigate={onNavigate}/>
      <div style={{ padding: isMobile ? "20px 16px 32px" : "20px 32px 40px", flex: 1 }}>
        {/* Header */}
        <div style={{ marginBottom: 20 }}>
          <h1 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 26 : 30, fontWeight: 400, color: t.text, margin: "0 0 4px", letterSpacing: "-0.02em" }}>
            {greeting}, <em style={{ color: `oklch(${theme === "dark" ? "0.72" : "0.56"} 0.17 ${HUE})` }}>Alex</em>.
          </h1>
          <p style={{ fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textMuted, margin: 0 }}>Welcome back to your workspace.</p>
        </div>

        <SetupBanner onNavigate={onNavigate}/>

        {/* Stats */}
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${statCols}, 1fr)`, gap: 12, margin: "20px 0" }}>
          <StatCard title="Quota tier" value="free" sub="8 messages/day" icon="activity"/>
          <StatCard title="Telegram Bot" value="Connected" sub="@example_bot" icon="message-square"/>
          <StatCard title="Instances" value="1 running" sub="2 total" icon="settings"/>
        </div>

        {/* Instances */}
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12 }}>
            <div style={{ fontFamily: "var(--ff-mono)", fontSize: 10, fontWeight: 600, letterSpacing: "0.26em", textTransform: "uppercase", color: t.textMuted }}>Instances</div>
            <button style={{ minHeight: 36, padding: "6px 14px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 8, fontFamily: "var(--ff-sans)", fontSize: 12, fontWeight: 500, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              {isMobile ? "New" : "New Instance"}
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {instances.map(inst => <InstanceRow key={inst.id} {...inst}/>)}
          </div>
        </div>

        {/* Skills CTA */}
        <div style={{ marginTop: 20, background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: 16, padding: "18px 18px", display: "flex", flexDirection: isMobile ? "column" : "row", gap: 14, justifyContent: "space-between", alignItems: isMobile ? "stretch" : "center" }}>
          <div>
            <div style={{ fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 600, color: t.text, marginBottom: 3 }}>Explore Skills</div>
            <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, color: t.textMuted }}>Give your agent superpowers with pre-built skill packs.</div>
          </div>
          <button onClick={() => onNavigate("skills")} style={{ minHeight: 40, padding: "9px 16px", background: "transparent", border: `1px solid ${t.cardBorderStrong}`, borderRadius: 9, color: t.text, fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: 500, cursor: "pointer", alignSelf: isMobile ? "stretch" : "auto" }}>Browse skills →</button>
        </div>
      </div>
    </div>
  );
}

Object.assign(window, { Dashboard });
