/** Paired outline/solid marks for the phone nav. Cutouts stay transparent in either theme and over Reels. */
export function TabIcon({ kind, active }: { kind: "reels" | "pipeline" | "pitches" | "jobs" | "harnesses"; active: boolean }) {
  const paths = {
    reels: "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z",
    pitches: "M12 2.5a7 7 0 0 1 4.5 12.36c-1.15.97-1.5 1.94-1.5 3.14H9c0-1.2-.35-2.17-1.5-3.14A7 7 0 0 1 12 2.5Z",
    jobs: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z",
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {kind === "reels" && <>
      <path d={active ? `${paths.reels} M10 10v7l6-3.5Z M4 7h16v1.5H4Z M7 3l2 4h2l-2-4Z M14 3l2 4h2l-2-4Z` : paths.reels} fill={active ? "currentColor" : "none"} fillRule="evenodd" stroke={active ? "none" : "currentColor"} />
      {!active && <><path d="M3 8h18M7 3l3 5m4-5 3 5" /><path d="m10 11 6 3.5-6 3.5Z" /></>}
    </>}
    {kind === "pipeline" && [3, 14].flatMap((x) => [3, 14].map((y) => <rect key={`${x}-${y}`} x={x} y={y} width="7" height="7" rx="1.5" fill={active ? "currentColor" : "none"} />))}
    {kind === "pitches" && <><path d={paths.pitches} fill={active ? "currentColor" : "none"} stroke={active ? "none" : "currentColor"} /><path d="M9.5 21h5" /></>}
    {kind === "jobs" && <>
      <path d={active ? `${paths.jobs} M8 7h8v1.5H8Z M8 11h8v1.5H8Z M8 15h5v1.5H8Z` : paths.jobs} fill={active ? "currentColor" : "none"} fillRule="evenodd" stroke={active ? "none" : "currentColor"} />
      {!active && <path d="M8 7.5h8m-8 4h8m-8 4h5" />}
    </>}
    {kind === "harnesses" && <>
      <rect x="6" y="6" width="12" height="12" rx="2" fill={active ? "currentColor" : "none"} />
      {!active && <rect x="9" y="9" width="6" height="6" rx="1" />}
      <path d="M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" />
    </>}
  </svg>;
}
