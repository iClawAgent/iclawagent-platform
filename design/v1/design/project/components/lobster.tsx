import React from "react";

export interface LobsterProps {
  size?: number;
  hue?: number;
  tilt?: number;
  style?: React.CSSProperties;
}

export interface CloudProps {
  width?: number;
  opacity?: number;
  style?: React.CSSProperties;
  fill?: string;
}

export interface FloatingLobsterProps {
  size: number;
  hue: number;
  tilt?: number;
  top: string;
  left?: string;
  right?: string;
  delay?: number;
  duration?: number;
  style?: React.CSSProperties;
}

export interface LobsterCloudSceneProps {
  hue?: number;
  density?: "sparse" | "medium" | "dense";
  dark?: boolean;
}

export function Lobster({ size = 120, hue = 18, tilt = 0, style = {} }: LobsterProps) {
  const fill = `oklch(0.68 0.18 ${hue})`;
  const strokeCol = `oklch(0.44 0.18 ${hue})`;
  const cheek = `oklch(0.88 0.10 ${hue - 8})`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 340 340"
      style={{ transform: `rotate(${tilt}deg)`, overflow: "visible", ...style }}
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="translate(0,-34)">
        {/* tail */}
        <path d="M150 218 Q170 232 190 218 L196 234 Q170 248 144 234 Z"
          fill={fill} stroke={strokeCol} strokeWidth="4" strokeLinejoin="round" />
        <path d="M154 222 Q160 233 149 236" fill="none" stroke={strokeCol} strokeWidth="3" strokeLinecap="round" />
        <path d="M170 223 Q170 237 170 237" fill="none" stroke={strokeCol} strokeWidth="3" strokeLinecap="round" />
        <path d="M186 222 Q180 233 191 236" fill="none" stroke={strokeCol} strokeWidth="3" strokeLinecap="round" />

        {/* body */}
        <ellipse cx="170" cy="156" rx="56" ry="72" fill={fill} stroke={strokeCol} strokeWidth="4" />

        {/* short antennae */}
        <path d="M157 83 Q151 73 145 69" fill="none" stroke={strokeCol} strokeWidth="4" strokeLinecap="round" />
        <path d="M183 83 Q189 73 195 69" fill="none" stroke={strokeCol} strokeWidth="4" strokeLinecap="round" />

        {/* arms */}
        <path d="M122 151 Q113 158 111 171 Q110 181 114 190"
          fill="none" stroke={strokeCol} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M218 151 Q227 158 229 171 Q230 181 226 190"
          fill="none" stroke={strokeCol} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />

        {/* face */}
        <circle cx="149" cy="143" r="9" fill="#3A1F17" />
        <circle cx="191" cy="143" r="9" fill="#3A1F17" />
        <circle cx="151" cy="140" r="3" fill="#FFFFFF" />
        <circle cx="193" cy="140" r="3" fill="#FFFFFF" />
        <ellipse cx="134" cy="158" rx="10" ry="6" fill={cheek} />
        <ellipse cx="206" cy="158" rx="10" ry="6" fill={cheek} />
        <path d="M158 165 Q170 174 182 165" fill="none" stroke="#3A1F17" strokeWidth="4" strokeLinecap="round" />

        {/* left claw */}
        <ellipse cx="120" cy="174" rx="12" ry="16" fill={fill} />
        <path
          d="M111 148 C93 153, 82 170, 84 188 C86 208, 102 221, 120 220 C135 219, 146 209, 149 194 C145 193, 140 190, 137 186 C141 182, 144 177, 146 171 C142 158, 129 148, 111 148 Z"
          fill={fill} stroke={strokeCol} strokeWidth="4" strokeLinejoin="round" />
        <path d="M137 186 Q131 183 128 178" fill="none" stroke={strokeCol} strokeWidth="3" strokeLinecap="round" />

        {/* right claw */}
        <ellipse cx="220" cy="174" rx="12" ry="16" fill={fill} />
        <path
          d="M229 148 C247 153, 258 170, 256 188 C254 208, 238 221, 220 220 C205 219, 194 209, 191 194 C195 193, 200 190, 203 186 C199 182, 196 177, 194 171 C198 158, 211 148, 229 148 Z"
          fill={fill} stroke={strokeCol} strokeWidth="4" strokeLinejoin="round" />
        <path d="M203 186 Q209 183 212 178" fill="none" stroke={strokeCol} strokeWidth="3" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Cloud({ width = 200, opacity = 1, style = {}, fill = "#ffffff" }: CloudProps) {
  const w = width;
  return (
    <svg
      width={w}
      height={w * 0.55}
      viewBox="0 0 200 110"
      style={{ opacity, ...style }}
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill={fill}>
        <circle cx="50" cy="70" r="28" />
        <circle cx="80" cy="50" r="34" />
        <circle cx="120" cy="45" r="38" />
        <circle cx="155" cy="65" r="30" />
        <rect x="40" y="70" width="130" height="30" rx="15" />
      </g>
      <ellipse cx="100" cy="95" rx="80" ry="6" fill="#000" opacity="0.04" />
    </svg>
  );
}

export function FloatingLobster({ size, hue, tilt = 0, top, left, right, delay = 0, duration = 6, style = {} }: FloatingLobsterProps) {
  return (
    <div
      style={{
        position: "absolute",
        top, left, right,
        animation: `lobsterDrift ${duration}s ease-in-out ${delay}s infinite`,
        ...style,
      }}
    >
      <Lobster size={size} hue={hue} tilt={tilt} />
    </div>
  );
}

export function LobsterCloudScene({ hue = 18, density = "medium", dark = false }: LobsterCloudSceneProps) {
  const cloudFill = dark ? "#5a5a6a" : "#ffffff";
  const configs = {
    sparse: { lobsters: 2, clouds: 3 },
    medium: { lobsters: 4, clouds: 5 },
    dense: { lobsters: 6, clouds: 7 },
  };
  const cfg = configs[density] ?? configs.medium;
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
      <div style={{ position: "absolute", top: "8%", left: "-4%", animation: "cloudDrift 26s linear infinite" }}>
        <Cloud width={260} opacity={0.95} fill={cloudFill} />
      </div>
      <div style={{ position: "absolute", top: "42%", left: "62%", animation: "cloudDrift 34s linear infinite reverse" }}>
        <Cloud width={220} opacity={0.9} fill={cloudFill} />
      </div>
      <div style={{ position: "absolute", top: "68%", left: "8%", animation: "cloudDrift 40s linear infinite" }}>
        <Cloud width={180} opacity={0.85} fill={cloudFill} />
      </div>
      {cfg.clouds >= 5 && (
        <div style={{ position: "absolute", top: "22%", left: "40%", animation: "cloudDrift 30s linear infinite reverse" }}>
          <Cloud width={140} opacity={0.7} fill={cloudFill} />
        </div>
      )}
      {cfg.clouds >= 5 && (
        <div style={{ position: "absolute", top: "78%", left: "70%", animation: "cloudDrift 36s linear infinite" }}>
          <Cloud width={200} opacity={0.9} fill={cloudFill} />
        </div>
      )}
      {cfg.clouds >= 7 && (
        <div style={{ position: "absolute", top: "4%", left: "68%" }}>
          <Cloud width={160} opacity={0.8} fill={cloudFill} />
        </div>
      )}
      {cfg.clouds >= 7 && (
        <div style={{ position: "absolute", top: "55%", left: "30%" }}>
          <Cloud width={120} opacity={0.6} fill={cloudFill} />
        </div>
      )}
      <FloatingLobster size={140} hue={hue} tilt={-12} top="14%" left="6%" delay={0} duration={7} />
      <FloatingLobster size={96} hue={hue + 12} tilt={18} top="32%" right="10%" delay={1.2} duration={8} />
      {cfg.lobsters >= 4 && (
        <FloatingLobster size={110} hue={hue - 8} tilt={-4} top="62%" left="22%" delay={0.6} duration={9} />
      )}
      {cfg.lobsters >= 4 && (
        <FloatingLobster size={80} hue={hue + 20} tilt={26} top="72%" right="20%" delay={2.1} duration={7.5} />
      )}
      {cfg.lobsters >= 6 && (
        <FloatingLobster size={64} hue={hue} tilt={-22} top="48%" left="50%" delay={1.8} duration={6.5} />
      )}
      {cfg.lobsters >= 6 && (
        <FloatingLobster size={58} hue={hue + 8} tilt={8} top="20%" left="52%" delay={3} duration={8.5} />
      )}
    </div>
  );
}
