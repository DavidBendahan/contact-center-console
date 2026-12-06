/** Four placeholder history rows, shaped like the real timeline. */
export function TimelineSkeleton() {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="row" style={{ gap: 14, flexWrap: 'nowrap', alignItems: 'flex-start', padding: '6px 0' }}>
          <span className="sk" style={{ width: 32, height: 32, borderRadius: 16, flex: 'none' }} />
          <span className="stack-sm" style={{ flex: 1, gap: 8 }}>
            <span className="sk" style={{ width: '35%', height: 8 }} />
            <span className="sk" style={{ width: `${80 - i * 10}%` }} />
          </span>
        </div>
      ))}
    </>
  )
}
