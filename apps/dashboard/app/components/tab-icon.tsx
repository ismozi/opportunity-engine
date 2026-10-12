/** Paired outline/solid marks for the phone nav. Cutouts stay transparent in either theme and over Reels. */
export function TabIcon({ kind, active }: { kind: "reels" | "pipeline" | "pitches" | "jobs" | "more"; active: boolean }) {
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
    {kind === "more" && <>
      {active ? <path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Z M7 7h10v1.5H7Z M7 11h10v1.5H7Z M7 15h10v1.5H7Z" fill="currentColor" fillRule="evenodd" stroke="none" /> : <><circle cx="12" cy="12" r="10" /><path d="M7 7.5h10m-10 4h10m-10 4h10" /></>}
    </>}
  </svg>;
}
