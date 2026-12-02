export function Bars({ level }: { level: number }) {
  const strength = Math.min(1, Math.sqrt(level) * 2.5)
  return (
    <span className="bars" aria-hidden="true">
      {[0.6, 1, 0.75, 0.9].map((weight, i) => (
        <i key={i} style={{ height: `${3 + 15 * strength * weight}px` }} />
      ))}
    </span>
  )
}
