// iClawAgent — Responsive Dashboard Sidebar with theme support + mobile drawer

const HUE = 40;

function SidebarIcon({ name, size = 15 }) {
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
  return <span ref={ref} style={{ display: "inline-flex", flexShrink: 0 }}/>;
}

function SidebarContent({ active, onNavigate, collapsed, onToggleCollapse, onClose, isMobile }) {
  const { t } = useTheme();
  const links = [
    { id: "dashboard", label: "Dashboard", icon: "layout-dashboard" },
    { id: "setup",     label: "Setup",     icon: "wrench" },
    { id: "skills",    label: "Skills",    icon: "puzzle" },
    { id: "workspace", label: "Workspace", icon: "file-text" },
    { id: "backups",   label: "Backups",   icon: "hard-drive" },
    { id: "settings",  label: "Settings",  icon: "settings" },
    { id: "telegram",  label: "Telegram",  icon: "message-square" },
  ];

  const showLabels = isMobile ? true : !collapsed;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: showLabels ? "16px 14px" : "16px 12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: showLabels ? 8 : 0 }}>
          <ClawLogo size={28} hue={HUE}/>
          {showLabels && <span style={{ fontFamily: "var(--ff-display)", fontSize: 15, fontWeight: 500, color: t.sidebarText, letterSpacing: "-0.02em", whiteSpace: "nowrap" }}>iClawAgent</span>}
        </div>
        {isMobile && (
          <button onClick={onClose} aria-label="Close menu" style={{ width: 36, height: 36, background: "transparent", border: "none", color: t.textSub, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        )}
      </div>
      <div style={{ height: 1, background: t.sidebarBorder }}/>
      <nav style={{ padding: 8, display: "flex", flexDirection: "column", gap: 2, flex: 1, overflowY: "auto" }}>
        {links.map(l => {
          const isActive = active === l.id;
          return (
            <button key={l.id} onClick={() => { onNavigate(l.id); if (isMobile) onClose && onClose(); }}
              style={{
                display: "flex", alignItems: "center", gap: showLabels ? 10 : 0,
                justifyContent: showLabels ? "flex-start" : "center",
                padding: showLabels ? (isMobile ? "12px 12px" : "8px 10px") : "9px 0",
                minHeight: isMobile ? 44 : "auto",
                borderRadius: 14, border: "none",
                background: isActive ? t.sidebarActive : "transparent",
                color: isActive ? t.sidebarText : t.sidebarMuted,
                fontFamily: "var(--ff-sans)", fontSize: isMobile ? 14 : 13, fontWeight: 500,
                cursor: "pointer", width: "100%", textAlign: "left",
                transition: "background 0.12s, color 0.12s",
              }}>
              <SidebarIcon name={l.icon} size={isMobile ? 16 : 14}/>
              {showLabels && <span style={{ whiteSpace: "nowrap" }}>{l.label}</span>}
            </button>
          );
        })}
      </nav>
      <div style={{ padding: "8px 10px" }}>
        <div style={{ height: 1, background: t.sidebarBorder, marginBottom: 10 }}/>
        {showLabels && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 2px", marginBottom: 6 }}>
            <div style={{ width: 28, height: 28, borderRadius: 999, background: "hsl(186,60%,20%)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, color: "hsl(186,88%,70%)", flexShrink: 0 }}>A</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 500, color: t.sidebarText, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>alex@example.com</div>
            </div>
          </div>
        )}
        {!isMobile && (
          <button onClick={onToggleCollapse}
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: "6px 0", background: "transparent", border: "none", borderRadius: 10, color: t.sidebarMuted, cursor: "pointer" }}>
            <SidebarIcon name={collapsed ? "panel-left-open" : "panel-left-close"} size={15}/>
          </button>
        )}
      </div>
    </>
  );
}

function Sidebar({ active, onNavigate, mobileOpen, onMobileClose }) {
  const { t } = useTheme();
  const { isMobile } = useViewport();
  const [collapsed, setCollapsed] = React.useState(false);

  // Lock body scroll on mobile drawer open
  React.useEffect(() => {
    if (isMobile && mobileOpen) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = prev; };
    }
  }, [isMobile, mobileOpen]);

  if (isMobile) {
    return (
      <>
        <div onClick={onMobileClose} style={{
          position: "fixed", inset: 0, background: t.overlayScrim, zIndex: 90,
          opacity: mobileOpen ? 1 : 0, pointerEvents: mobileOpen ? "auto" : "none",
          transition: "opacity 0.25s",
        }}/>
        <aside style={{
          position: "fixed", top: 0, left: 0, bottom: 0, width: "82vw", maxWidth: 300,
          background: t.sidebarBg, borderRight: `1px solid ${t.sidebarBorder}`,
          zIndex: 91,
          transform: mobileOpen ? "translateX(0)" : "translateX(-100%)",
          transition: "transform 0.28s ease",
          display: "flex", flexDirection: "column",
        }}>
          <SidebarContent active={active} onNavigate={onNavigate} collapsed={false} onClose={onMobileClose} isMobile={true}/>
        </aside>
      </>
    );
  }

  return (
    <div style={{
      width: collapsed ? 56 : 220,
      background: t.sidebarBg,
      borderRight: `1px solid ${t.sidebarBorder}`,
      display: "flex", flexDirection: "column", flexShrink: 0,
      transition: "width 0.25s", overflow: "hidden",
    }}>
      <SidebarContent active={active} onNavigate={onNavigate} collapsed={collapsed} onToggleCollapse={() => setCollapsed(c => !c)} isMobile={false}/>
    </div>
  );
}

Object.assign(window, { Sidebar });
