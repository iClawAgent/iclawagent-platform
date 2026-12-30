// Theme system — dark/light tokens + ThemeContext + ThemeToggle component
// Uses CSS custom properties applied to :root via [data-theme] attribute

const THEMES = {
  dark: {
    bg: "#1c1917",
    bgAlt: "#141210",
    bgDeep: "#0e0d0b",
    card: "#252220",
    cardAlt: "rgba(255,255,255,0.06)",
    cardBorder: "rgba(255,255,255,0.08)",
    cardBorderStrong: "rgba(255,255,255,0.14)",
    text: "#f2ece6",
    textSub: "#c4b0a6",
    textMuted: "#8a7a70",
    textFaint: "#4a3c34",
    navBg: "rgba(28,25,22,0.92)",
    navBorder: "rgba(255,255,255,0.06)",
    inputBg: "#2e2a27",
    inputBorder: "rgba(255,255,255,0.10)",
    sidebarBg: "hsl(24,8%,12%)",
    sidebarBorder: "hsl(24,8%,18%)",
    sidebarActive: "hsl(24,8%,18%)",
    sidebarText: "hsl(30,25%,93%)",
    sidebarMuted: "hsl(25,8%,53%)",
    overlayScrim: "rgba(0,0,0,0.55)",
  },
  light: {
    bg: "#fbf7f0",
    bgAlt: "#f3ede6",
    bgDeep: "#ece4d8",
    card: "#ffffff",
    cardAlt: "rgba(0,0,0,0.03)",
    cardBorder: "rgba(0,0,0,0.07)",
    cardBorderStrong: "rgba(0,0,0,0.14)",
    text: "#201815",
    textSub: "#4a4037",
    textMuted: "#8a7d73",
    textFaint: "#c8b9ad",
    navBg: "rgba(251,247,240,0.88)",
    navBorder: "rgba(0,0,0,0.06)",
    inputBg: "#ffffff",
    inputBorder: "rgba(0,0,0,0.10)",
    sidebarBg: "#f8f3eb",
    sidebarBorder: "rgba(0,0,0,0.07)",
    sidebarActive: "rgba(0,0,0,0.06)",
    sidebarText: "#201815",
    sidebarMuted: "#7a6e63",
    overlayScrim: "rgba(40,30,22,0.40)",
  },
};

const ThemeContext = React.createContext({ theme: "dark", t: THEMES.dark, toggle: () => {} });

function ThemeProvider({ children }) {
  const [theme, setTheme] = React.useState(() => {
    try { return localStorage.getItem("iclaw-theme") || "dark"; } catch { return "dark"; }
  });
  React.useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem("iclaw-theme", theme); } catch {}
  }, [theme]);
  const toggle = React.useCallback(() => setTheme(p => p === "dark" ? "light" : "dark"), []);
  const value = React.useMemo(() => ({ theme, t: THEMES[theme], toggle }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

function useTheme() { return React.useContext(ThemeContext); }

function ThemeToggle({ size = 36, style = {} }) {
  const { theme, toggle, t } = useTheme();
  const isDark = theme === "dark";
  return (
    <button
      onClick={toggle}
      aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
      title={`Switch to ${isDark ? "light" : "dark"} mode`}
      style={{
        width: size, height: size, minWidth: size,
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        background: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
        border: `1px solid ${t.cardBorder}`,
        borderRadius: 999,
        color: t.textSub,
        cursor: "pointer",
        transition: "background 0.15s, color 0.15s, transform 0.25s",
        ...style,
      }}
    >
      {isDark ? (
        // Moon
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
      ) : (
        // Sun
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
      )}
    </button>
  );
}

// useViewport — observes window width and returns { isMobile, isTablet, width }
// Mobile: <= 768px
function useViewport() {
  const [w, setW] = React.useState(() => typeof window !== "undefined" ? window.innerWidth : 1280);
  React.useEffect(() => {
    const onR = () => setW(window.innerWidth);
    window.addEventListener("resize", onR);
    return () => window.removeEventListener("resize", onR);
  }, []);
  return { width: w, isMobile: w <= 768, isTablet: w <= 1024 };
}

Object.assign(window, { ThemeProvider, ThemeContext, useTheme, ThemeToggle, useViewport, THEMES });
