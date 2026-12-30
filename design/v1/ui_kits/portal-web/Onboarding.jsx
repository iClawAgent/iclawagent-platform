// iClawAgent — Responsive 3-step Onboarding / Setup flow with theme support

const HUE = 40;

function ProgressRail({ step, horizontal }) {
  const { t, theme } = useTheme();
  const steps = [
    { n: 1, label: "Choose AI access", desc: "API key or OAuth" },
    { n: 2, label: "Link Telegram", desc: "Connect your bot" },
    { n: 3, label: "Provision workspace", desc: "Launch your container" },
  ];

  if (horizontal) {
    // Compact horizontal version for mobile
    return (
      <div style={{ width: "100%", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px", marginBottom: 12 }}>
          {steps.map((s, i) => {
            const done = step > s.n;
            const active = step === s.n;
            return (
              <React.Fragment key={s.n}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 999, background: (done || active) ? `oklch(0.58 0.17 ${HUE})` : (theme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)"), display: "flex", alignItems: "center", justifyContent: "center", boxShadow: active ? `0 0 0 4px oklch(0.58 0.17 ${HUE} / 0.18)` : "none" }}>
                    {done ? (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3"><polyline points="20,6 9,17 4,12"/></svg>
                    ) : (
                      <span style={{ fontFamily: "var(--ff-mono)", fontSize: 11, fontWeight: 700, color: active ? "#fff" : t.textMuted }}>{s.n}</span>
                    )}
                  </div>
                  <div style={{ fontFamily: "var(--ff-sans)", fontSize: 10, fontWeight: active ? 600 : 500, color: active ? t.text : t.textMuted, textAlign: "center", maxWidth: 88, lineHeight: 1.2 }}>{s.label}</div>
                </div>
                {i < steps.length - 1 && (
                  <div style={{ flex: 1, height: 2, background: step > s.n ? `oklch(0.58 0.17 ${HUE})` : (theme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.10)"), margin: "0 6px", marginBottom: 22, borderRadius: 2 }}/>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div style={{ width: 260, flexShrink: 0 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
        {steps.map((s, i) => {
          const done = step > s.n;
          const active = step === s.n;
          return (
            <div key={s.n} style={{ display: "flex", gap: 12, alignItems: "flex-start", position: "relative" }}>
              {i < steps.length - 1 && (
                <div style={{ position: "absolute", left: 16, top: 32, width: 2, height: 40, background: done ? `oklch(0.58 0.17 ${HUE})` : (theme === "dark" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.10)"), borderRadius: 2 }}/>
              )}
              <div style={{ width: 32, height: 32, borderRadius: 999, background: done ? `oklch(0.58 0.17 ${HUE})` : active ? `oklch(0.58 0.17 ${HUE})` : (theme === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"), border: active ? `2px solid oklch(0.58 0.17 ${HUE})` : "none", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, zIndex: 1, boxShadow: active ? `0 0 0 4px oklch(0.58 0.17 ${HUE} / 0.15)` : "none" }}>
                {done ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5"><polyline points="20,6 9,17 4,12"/></svg>
                ) : (
                  <span style={{ fontFamily: "var(--ff-mono)", fontSize: 12, fontWeight: 700, color: active ? "#fff" : t.textMuted }}>{s.n}</span>
                )}
              </div>
              <div style={{ paddingBottom: 36 }}>
                <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: active ? 600 : 500, color: active ? t.text : done ? t.textSub : t.textMuted, marginTop: 6 }}>{s.label}</div>
                <div style={{ fontFamily: "var(--ff-sans)", fontSize: 11, color: t.textMuted, marginTop: 2 }}>{s.desc}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 8, background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: 16, padding: "14px 16px", display: "flex", gap: 10, alignItems: "flex-start" }}>
        <div style={{ animation: "lobsterDrift 6s ease-in-out infinite" }}><Lobster size={36} hue={HUE} tilt={-8}/></div>
        <div>
          <div style={{ fontFamily: "var(--ff-sans)", fontSize: 12, fontWeight: 600, color: t.text, marginBottom: 3 }}>Need a hand?</div>
          <div style={{ fontFamily: "var(--ff-sans)", fontSize: 11, color: t.textMuted, lineHeight: 1.5 }}>Your lobster is ready to help. Check the docs or start a chat.</div>
        </div>
      </div>
    </div>
  );
}

function StepLLM({ onNext }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const [mode, setMode] = React.useState("starter");
  const [key, setKey] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);
  const options = [
    { value: "starter", eyebrow: "Starter", title: "Gemini Key", desc: "Use our shared Gemini 2.0 Flash key. Zero setup. Quota-limited." },
    { value: "api_key", title: "API Key",  desc: "Paste your OpenAI, Anthropic, or Gemini API key. Full control." },
    { value: "oauth",   title: "OpenAI OAuth", desc: "Verify via device code. No key required." },
  ];
  const cyanBorder = "hsl(186,70%,45%)";
  const cyanBg = theme === "dark" ? "rgba(34,211,238,0.10)" : "hsl(186,88%,97%)";
  const inputBg = theme === "dark" ? t.inputBg : "#fff";
  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: isMobile ? 24 : 32, overflow: "hidden", boxShadow: theme === "dark" ? "none" : "0 24px 80px rgba(15,23,42,0.08)" }}>
      <div style={{ padding: isMobile ? "20px 20px 18px" : "22px 28px 20px", borderBottom: `1px solid ${t.cardBorder}`, background: theme === "dark" ? "transparent" : "rgba(255,255,255,0.8)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: "var(--ff-mono)", fontSize: 10, letterSpacing: "0.26em", textTransform: "uppercase", color: t.textMuted, marginBottom: 6 }}>Step 1 of 3</div>
            <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 22 : 28, fontWeight: 500, letterSpacing: "-0.03em", color: t.text, margin: 0 }}>Choose AI access</h2>
            <p style={{ fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textSub, margin: "6px 0 0", lineHeight: 1.5 }}>Pick how your agent should authenticate with AI providers.</p>
          </div>
          {!isMobile && <span style={{ background: theme === "dark" ? "rgba(34,211,238,0.10)" : "hsl(186,30%,92%)", border: "1px solid hsl(186,40%,60%)", borderRadius: 999, padding: "4px 12px", fontFamily: "var(--ff-sans)", fontSize: 11, fontWeight: 600, color: theme === "dark" ? "hsl(186,80%,70%)" : "hsl(186,60%,30%)", whiteSpace: "nowrap" }}>One primary decision</span>}
        </div>
      </div>
      <div style={{ padding: isMobile ? "18px 20px" : "22px 28px" }}>
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(3,1fr)", gap: 10, marginBottom: 18 }}>
          {options.map(o => {
            const sel = mode === o.value;
            return (
              <button key={o.value} onClick={() => setMode(o.value)}
                style={{ borderRadius: 20, border: sel ? `1.5px solid ${cyanBorder}` : `1px solid ${t.cardBorder}`, background: sel ? cyanBg : (theme === "dark" ? "rgba(255,255,255,0.03)" : t.card), padding: "14px 14px", textAlign: "left", cursor: "pointer", transition: "all 0.15s", boxShadow: sel ? "0 8px 24px rgba(8,145,178,0.10)" : "none", minHeight: 64 }}>
                {o.eyebrow && <div style={{ fontFamily: "var(--ff-mono)", fontSize: 9, fontWeight: 600, letterSpacing: "0.24em", textTransform: "uppercase", color: theme === "dark" ? "hsl(186,80%,70%)" : "hsl(186,60%,35%)", marginBottom: 4 }}>{o.eyebrow}</div>}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 600, color: t.text }}>{o.title}</div>
                  <div style={{ width: 18, height: 18, borderRadius: 999, border: sel ? `1.5px solid ${cyanBorder}` : `1px solid ${t.cardBorderStrong}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {sel && <div style={{ width: 9, height: 9, borderRadius: 999, background: cyanBorder }}/>}
                  </div>
                </div>
                <p style={{ fontFamily: "var(--ff-sans)", fontSize: 12, color: t.textMuted, margin: "6px 0 0", lineHeight: 1.5 }}>{o.desc}</p>
              </button>
            );
          })}
        </div>
        {mode === "api_key" && (
          <div style={{ background: theme === "dark" ? "rgba(255,255,255,0.03)" : "hsl(30,20%,96%)", border: `1px solid ${t.cardBorder}`, borderRadius: 18, padding: "16px 18px", marginBottom: 16 }}>
            <div style={{ fontFamily: "var(--ff-sans)", fontSize: 12, fontWeight: 500, color: t.textSub, marginBottom: 8 }}>API key</div>
            <div style={{ position: "relative" }}>
              <input type={showKey ? "text" : "password"} placeholder="Paste your provider API key" value={key} onChange={e => setKey(e.target.value)}
                style={{ width: "100%", height: 48, background: inputBg, border: `1px solid ${t.cardBorderStrong}`, borderRadius: 14, padding: "0 44px 0 14px", fontFamily: "var(--ff-sans)", fontSize: 14, color: t.text, outline: "none", boxSizing: "border-box" }}/>
              <button onClick={() => setShowKey(s => !s)} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: t.textMuted, width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
            </div>
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <button onClick={onNext} style={{ minHeight: 48, padding: "12px 24px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 500, cursor: "pointer", boxShadow: `0 8px 20px oklch(0.55 0.17 ${HUE} / 0.25)`, width: isMobile ? "100%" : "auto" }}>Save & Continue →</button>
        </div>
      </div>
    </div>
  );
}

function StepTelegram({ onNext, onBack }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const [mode, setMode] = React.useState("hosted");
  const options = [
    { value: "hosted", title: "Use hosted bot", badge: "@example_bot", desc: "Zero setup. Uses our platform bot. Works instantly." },
    { value: "byob",   title: "Bring your own bot", badge: "Custom", desc: "Connect your own Telegram bot token for full brand control." },
  ];
  const cyanBorder = "hsl(186,70%,45%)";
  const cyanBg = theme === "dark" ? "rgba(34,211,238,0.10)" : "hsl(186,88%,97%)";
  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: isMobile ? 24 : 32, overflow: "hidden", boxShadow: theme === "dark" ? "none" : "0 24px 80px rgba(15,23,42,0.08)" }}>
      <div style={{ padding: isMobile ? "20px 20px 18px" : "22px 28px 20px", borderBottom: `1px solid ${t.cardBorder}`, background: theme === "dark" ? "transparent" : "rgba(255,255,255,0.8)" }}>
        <div style={{ fontFamily: "var(--ff-mono)", fontSize: 10, letterSpacing: "0.26em", textTransform: "uppercase", color: t.textMuted, marginBottom: 6 }}>Step 2 of 3</div>
        <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 22 : 28, fontWeight: 500, letterSpacing: "-0.03em", color: t.text, margin: 0 }}>Link a chat app</h2>
        <p style={{ fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textSub, margin: "6px 0 0", lineHeight: 1.5 }}>Choose how your agent receives messages from Telegram.</p>
      </div>
      <div style={{ padding: isMobile ? "18px 20px" : "22px 28px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
          {options.map(o => {
            const sel = mode === o.value;
            return (
              <button key={o.value} onClick={() => setMode(o.value)}
                style={{ borderRadius: 20, border: sel ? `1.5px solid ${cyanBorder}` : `1px solid ${t.cardBorder}`, background: sel ? cyanBg : (theme === "dark" ? "rgba(255,255,255,0.03)" : t.card), padding: "14px 16px", textAlign: "left", cursor: "pointer", transition: "all 0.15s", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 60 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                    <div style={{ fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 600, color: t.text }}>{o.title}</div>
                    <span style={{ background: sel ? (theme === "dark" ? "rgba(34,211,238,0.15)" : "hsl(186,40%,90%)") : (theme === "dark" ? "rgba(255,255,255,0.06)" : "hsl(30,20%,93%)"), border: `1px solid ${sel ? "hsl(186,50%,55%)" : t.cardBorder}`, borderRadius: 999, padding: "2px 8px", fontFamily: "var(--ff-mono)", fontSize: 10, color: sel ? (theme === "dark" ? "hsl(186,80%,70%)" : "hsl(186,60%,30%)") : t.textMuted }}>{o.badge}</span>
                  </div>
                  <p style={{ fontFamily: "var(--ff-sans)", fontSize: 12, color: t.textMuted, margin: 0 }}>{o.desc}</p>
                </div>
                <div style={{ width: 20, height: 20, borderRadius: 999, border: sel ? `1.5px solid ${cyanBorder}` : `1px solid ${t.cardBorderStrong}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  {sel && <div style={{ width: 10, height: 10, borderRadius: 999, background: cyanBorder }}/>}
                </div>
              </button>
            );
          })}
        </div>
        {mode === "hosted" && (
          <div style={{ background: theme === "dark" ? "rgba(34,211,238,0.08)" : "hsl(186,30%,96%)", border: "1px solid hsl(186,40%,55%)", borderRadius: 14, padding: "12px 14px", marginBottom: 16, fontFamily: "var(--ff-sans)", fontSize: 13, color: theme === "dark" ? "hsl(186,80%,80%)" : "hsl(186,60%,30%)", lineHeight: 1.5 }}>
            Start a conversation with <strong>@example_shared_bot</strong> on Telegram and send <code style={{ background: "rgba(0,0,0,0.10)", borderRadius: 4, padding: "1px 5px" }}>/start</code> to link your account.
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexDirection: isMobile ? "column-reverse" : "row" }}>
          <button onClick={onBack} style={{ minHeight: 48, padding: "12px 22px", background: "transparent", border: `1px solid ${t.cardBorderStrong}`, borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textSub, cursor: "pointer", width: isMobile ? "100%" : "auto" }}>← Back</button>
          <button onClick={onNext} style={{ minHeight: 48, padding: "12px 24px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 500, cursor: "pointer", boxShadow: `0 8px 20px oklch(0.55 0.17 ${HUE} / 0.25)`, width: isMobile ? "100%" : "auto" }}>Save & Continue →</button>
        </div>
      </div>
    </div>
  );
}

function StepWorkspace({ onNext, onBack }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const [provider, setProvider] = React.useState("zeabur");
  const [region, setRegion] = React.useState("tencent-sv");
  const [provisioning, setProvisioning] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const cyanBorder = "hsl(186,70%,45%)";
  const cyanBg = theme === "dark" ? "rgba(34,211,238,0.10)" : "hsl(186,88%,97%)";

  function handleProvision() {
    setProvisioning(true);
    setProgress(0);
    const iv = setInterval(() => {
      setProgress(p => {
        if (p >= 100) { clearInterval(iv); setTimeout(onNext, 600); return 100; }
        return p + Math.random() * 12;
      });
    }, 300);
  }

  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: isMobile ? 24 : 32, overflow: "hidden", boxShadow: theme === "dark" ? "none" : "0 24px 80px rgba(15,23,42,0.08)" }}>
      <div style={{ padding: isMobile ? "20px 20px 18px" : "22px 28px 20px", borderBottom: `1px solid ${t.cardBorder}`, background: theme === "dark" ? "transparent" : "rgba(255,255,255,0.8)" }}>
        <div style={{ fontFamily: "var(--ff-mono)", fontSize: 10, letterSpacing: "0.26em", textTransform: "uppercase", color: t.textMuted, marginBottom: 6 }}>Step 3 of 3</div>
        <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 22 : 28, fontWeight: 500, letterSpacing: "-0.03em", color: t.text, margin: 0 }}>Provision workspace</h2>
        <p style={{ fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textSub, margin: "6px 0 0" }}>Launch your private AI container. Ready in ~90 seconds.</p>
      </div>
      <div style={{ padding: isMobile ? "18px 20px" : "22px 28px" }}>
        {!provisioning ? (
          <>
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: 600, color: t.textSub, marginBottom: 8 }}>Infrastructure Provider</div>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10 }}>
                {[{ value: "zeabur", label: "Zeabur", desc: "Recommended. Simple deploys." }, { value: "fly", label: "Fly.io", desc: "Global edge. More control." }].map(p => (
                  <button key={p.value} onClick={() => setProvider(p.value)}
                    style={{ borderRadius: 16, border: provider === p.value ? `1.5px solid ${cyanBorder}` : `1px solid ${t.cardBorder}`, background: provider === p.value ? cyanBg : (theme === "dark" ? "rgba(255,255,255,0.03)" : "#fafafa"), padding: "14px 14px", textAlign: "left", cursor: "pointer", position: "relative", minHeight: 60 }}>
                    {p.value === "zeabur" && <span style={{ position: "absolute", top: -8, right: 10, background: theme === "dark" ? "rgba(34,211,238,0.20)" : "hsl(186,60%,90%)", border: "1px solid hsl(186,50%,60%)", borderRadius: 999, padding: "2px 8px", fontSize: 9, fontWeight: 600, color: theme === "dark" ? "hsl(186,80%,75%)" : "hsl(186,60%,30%)", fontFamily: "var(--ff-sans)" }}>Recommended</span>}
                    <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: 600, color: t.text }}>{p.label}</div>
                    <div style={{ fontFamily: "var(--ff-sans)", fontSize: 11, color: t.textMuted, marginTop: 3 }}>{p.desc}</div>
                  </button>
                ))}
              </div>
            </div>
            <div style={{ marginBottom: 22 }}>
              <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, fontWeight: 600, color: t.textSub, marginBottom: 8 }}>Region</div>
              <div style={{ position: "relative" }}>
                <select value={region} onChange={e => setRegion(e.target.value)}
                  style={{ width: "100%", appearance: "none", height: 48, background: theme === "dark" ? t.inputBg : "#fafafa", border: `1px solid ${t.cardBorderStrong}`, borderRadius: 12, padding: "0 36px 0 14px", fontFamily: "var(--ff-sans)", fontSize: 14, color: t.text, outline: "none", boxSizing: "border-box" }}>
                  <option value="tencent-sv">Silicon Valley (tencent)</option>
                  <option value="tencent-tokyo">Tokyo (tencent)</option>
                  <option value="tencent-sg">Singapore (tencent)</option>
                </select>
                <svg style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={t.textMuted} strokeWidth="2"><polyline points="6,9 12,15 18,9"/></svg>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexDirection: isMobile ? "column-reverse" : "row" }}>
              <button onClick={onBack} style={{ minHeight: 48, padding: "12px 22px", background: "transparent", border: `1px solid ${t.cardBorderStrong}`, borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 14, color: t.textSub, cursor: "pointer", width: isMobile ? "100%" : "auto" }}>← Back</button>
              <button onClick={handleProvision} style={{ minHeight: 48, padding: "12px 24px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 14, fontWeight: 500, cursor: "pointer", boxShadow: `0 8px 20px oklch(0.55 0.17 ${HUE} / 0.25)`, width: isMobile ? "100%" : "auto" }}>OpenClaw →</button>
            </div>
          </>
        ) : (
          <div style={{ textAlign: "center", padding: "20px 0 10px" }}>
            <div style={{ animation: "lobsterHeroBob 4s ease-in-out infinite", display: "inline-block", marginBottom: 16 }}>
              <Lobster size={80} hue={HUE} tilt={-4}/>
            </div>
            <div style={{ fontFamily: "var(--ff-display)", fontSize: 20, fontWeight: 500, color: t.text, marginBottom: 8 }}>Provisioning your workspace…</div>
            <div style={{ fontFamily: "var(--ff-sans)", fontSize: 13, color: t.textMuted, marginBottom: 20 }}>This usually takes about 90 seconds.</div>
            <div style={{ background: theme === "dark" ? "rgba(255,255,255,0.08)" : "hsl(30,20%,92%)", borderRadius: 999, height: 8, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${Math.min(progress, 100)}%`, background: `oklch(0.58 0.17 ${HUE})`, borderRadius: 999, transition: "width 0.4s ease" }}/>
            </div>
            <div style={{ fontFamily: "var(--ff-mono)", fontSize: 11, color: t.textMuted, marginTop: 8 }}>{Math.min(Math.round(progress), 100)}% complete</div>
          </div>
        )}
      </div>
    </div>
  );
}

function StepComplete({ onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  return (
    <div style={{ background: t.card, border: `1px solid ${t.cardBorder}`, borderRadius: isMobile ? 24 : 32, overflow: "hidden", boxShadow: theme === "dark" ? "none" : "0 24px 80px rgba(15,23,42,0.08)", textAlign: "center", padding: isMobile ? "36px 24px" : "48px 40px" }}>
      <div style={{ animation: "lobsterHeroBob 4s ease-in-out infinite", display: "inline-block", marginBottom: 20 }}>
        <Lobster size={isMobile ? 84 : 100} hue={HUE} tilt={-4}/>
      </div>
      <h2 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 26 : 32, fontWeight: 500, color: t.text, margin: "0 0 12px", letterSpacing: "-0.03em" }}>Your lobster is ready.</h2>
      <p style={{ fontFamily: "var(--ff-sans)", fontSize: 15, color: t.textSub, margin: "0 0 32px", lineHeight: 1.6, maxWidth: 400, marginLeft: "auto", marginRight: "auto" }}>Workspace provisioned and Telegram connected. Open your bot and say hello.</p>
      <button onClick={() => onNavigate("dashboard")} style={{ minHeight: 48, padding: "14px 32px", background: `oklch(0.58 0.17 ${HUE})`, color: "#fff", border: "none", borderRadius: 14, fontFamily: "var(--ff-sans)", fontSize: 15, fontWeight: 600, cursor: "pointer", boxShadow: `0 10px 30px oklch(0.55 0.17 ${HUE} / 0.30)`, width: isMobile ? "100%" : "auto" }}>Go to dashboard →</button>
    </div>
  );
}

function Onboarding({ onNavigate }) {
  const { t, theme } = useTheme();
  const { isMobile } = useViewport();
  const [step, setStep] = React.useState(1);

  const setupBg = theme === "dark"
    ? `radial-gradient(circle at top left, rgba(34,211,238,0.10), transparent 34%), radial-gradient(circle at top right, rgba(16,185,129,0.08), transparent 30%), linear-gradient(180deg, ${t.bgAlt} 0%, ${t.bg} 100%)`
    : `radial-gradient(circle at top left, rgba(34,211,238,0.12), transparent 34%), radial-gradient(circle at top right, rgba(16,185,129,0.10), transparent 26%), linear-gradient(180deg, #f7f4ee 0%, #f5f7fb 48%, #eef8f8 100%)`;

  return (
    <div style={{ minHeight: "100vh", background: setupBg, padding: isMobile ? "20px 16px 32px" : "32px 24px", boxSizing: "border-box" }} data-screen-label="02 Onboarding">
      <div style={{ maxWidth: 1000, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: isMobile ? 20 : 28, gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ClawLogo size={26} hue={HUE}/>
            <span style={{ fontFamily: "var(--ff-display)", fontSize: 18, fontWeight: 500, color: t.text, letterSpacing: "-0.02em" }}>iClawAgent</span>
          </div>
          <ThemeToggle/>
        </div>
        <h1 style={{ fontFamily: "var(--ff-display)", fontSize: isMobile ? 28 : 36, fontWeight: 500, letterSpacing: "-0.04em", color: t.text, margin: "0 0 6px" }}>
          Let's meet your <em style={{ color: `oklch(0.58 0.17 ${HUE})` }}>lobster</em>.
        </h1>
        <p style={{ fontFamily: "var(--ff-sans)", fontSize: 15, color: t.textMuted, marginBottom: isMobile ? 20 : 32 }}>Make three decisions.</p>

        {isMobile ? (
          <>
            {step <= 3 && <ProgressRail step={step} horizontal={true}/>}
            <div>
              {step === 1 && <StepLLM onNext={() => setStep(2)}/>}
              {step === 2 && <StepTelegram onNext={() => setStep(3)} onBack={() => setStep(1)}/>}
              {step === 3 && <StepWorkspace onNext={() => setStep(4)} onBack={() => setStep(2)}/>}
              {step === 4 && <StepComplete onNavigate={onNavigate}/>}
            </div>
          </>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "260px 1fr", gap: 28, alignItems: "start" }}>
            <ProgressRail step={step}/>
            <div>
              {step === 1 && <StepLLM onNext={() => setStep(2)}/>}
              {step === 2 && <StepTelegram onNext={() => setStep(3)} onBack={() => setStep(1)}/>}
              {step === 3 && <StepWorkspace onNext={() => setStep(4)} onBack={() => setStep(2)}/>}
              {step === 4 && <StepComplete onNavigate={onNavigate}/>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

Object.assign(window, { Onboarding });
