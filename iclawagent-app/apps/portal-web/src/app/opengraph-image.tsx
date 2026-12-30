import { ImageResponse } from 'next/og'
import { ICLAW_ICON_BACKGROUND, ICLAW_ICON_FILL_RULE, ICLAW_ICON_PATHS, ICLAW_ICON_VIEWBOX } from './icon-data'

export const runtime = 'edge'

export const alt = 'iClawAgent — An isolated AI agent for every member of your team'

export const size = {
  width: 1200,
  height: 630,
}

export const contentType = 'image/png'

export default function OgImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #050505 0%, #1a1a2e 50%, #16213e 100%)',
        padding: '60px',
        gap: '48px',
      }}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={ICLAW_ICON_VIEWBOX}
        width="200"
        height="200"
      >
        <rect
          x={ICLAW_ICON_BACKGROUND.x}
          y={ICLAW_ICON_BACKGROUND.y}
          width={ICLAW_ICON_BACKGROUND.width}
          height={ICLAW_ICON_BACKGROUND.height}
          rx={ICLAW_ICON_BACKGROUND.rx}
          fill="#ffffff"
        />
        {ICLAW_ICON_PATHS.map((d) => (
          <path
            key={d}
            d={d}
            fill="#050505"
            fillRule={ICLAW_ICON_FILL_RULE}
          />
        ))}
      </svg>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div
          style={{
            fontSize: '64px',
            fontWeight: 700,
            color: '#ffffff',
            lineHeight: 1.1,
          }}
        >
          iClawAgent
        </div>
        <div
          style={{
            fontSize: '28px',
            fontWeight: 400,
            color: '#a0aec0',
            lineHeight: 1.4,
            maxWidth: '600px',
          }}
        >
          An isolated AI agent for every member of your team
        </div>
      </div>
    </div>,
    { ...size }
  )
}
