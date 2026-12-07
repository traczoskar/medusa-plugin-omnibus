import type { SVGProps } from "react"

/** Violet of the lowest point. */
const ACCENT = "#9d6bff"

type OmnibusIconProps = SVGProps<SVGSVGElement> & { color?: string }

/**
 * Sidebar icon: a calendar, for the window of days, with a price line that
 * drops to its lowest point, the reference price, in violet. The rest
 * follows the text color like Medusa's own icons.
 */
export const OmnibusIcon = ({ color = "currentColor", ...props }: OmnibusIconProps) => (
  <svg
    width={15}
    height={15}
    viewBox="0 0 15 15"
    fill="none"
    stroke={color}
    strokeWidth={1.5}
    strokeLinejoin="round"
    strokeLinecap="round"
    aria-hidden="true"
    {...props}
  >
    <rect x={1.75} y={2.75} width={11.5} height={10.5} rx={2} />
    <path d="M5 1.5v2.5M10 1.5v2.5" />
    <path d="M4.2 7.2l2.3 2.6 1.6-1.2" />
    <path d="M8.1 8.6l1.4 1" stroke={ACCENT} />
    <circle cx={10.4} cy={10} r={1.25} fill={ACCENT} stroke="none" />
  </svg>
)
