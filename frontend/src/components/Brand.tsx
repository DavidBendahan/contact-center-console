import logoUrl from '../assets/brand/squaretalk-logo.svg'

// Official Squaretalk artwork, unmodified (src/assets/brand/SOURCE.md). The logo's wordmark is
// dark and no reversed version is published, so on our navy surfaces it sits on a white plate
// rather than being recoloured. Sizes are explicit so nothing shifts while it loads.
const LOGO_RATIO = 339.65 / 83.43

export function SquaretalkLogo({ height = 20 }: { height?: number }) {
  return (
    <span className="brand-plate">
      <img src={logoUrl} alt="Squaretalk" width={Math.round(height * LOGO_RATIO)} height={height} />
    </span>
  )
}

