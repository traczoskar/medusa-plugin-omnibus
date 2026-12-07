import type { SVGProps } from "react"

/** Violet of the tag and of the lowest point. */
const ACCENT = "#9d6bff"

type OmnibusIconProps = SVGProps<SVGSVGElement> & { color?: string }

/**
 * Sidebar icon: a violet price tag whose price line drops to its lowest
 * point, the reference price, marked in violet. The price line follows the
 * text color like Medusa's own icons.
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
    <path d="M2 7.5 7.5 2H13v5.5L7.5 13z" stroke={ACCENT} />
    <circle cx={10.3} cy={4.7} r={0.9} stroke={ACCENT} />
    <path d="M4.4 7.3h1.9l1.5 1.7" />
    <circle cx={8.55} cy={9.75} r={1.3} fill={ACCENT} stroke="none" />
  </svg>
)
