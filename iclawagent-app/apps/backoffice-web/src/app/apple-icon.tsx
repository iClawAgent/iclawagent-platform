import { ImageResponse } from 'next/og'
import { ICLAW_ICON_BACKGROUND, ICLAW_ICON_FILL_RULE, ICLAW_ICON_PATHS, ICLAW_ICON_VIEWBOX } from './icon-data'

export const runtime = 'edge'

export const size = {
  width: 180,
  height: 180,
}

export const contentType = 'image/png'

export default function Icon() {
  return new ImageResponse(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={ICLAW_ICON_VIEWBOX} width="100%" height="100%">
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
    </svg>,
    {
      ...size,
    }
  )
}
