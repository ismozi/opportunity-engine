/** Shown the moment you tap, while the next screen's data loads: the tap always answers at once. */
export default function Loading() {
  return (
    <div className="page skeleton-page" aria-busy="true" aria-label="Loading">
      <div className="sk sk-title" />
      <div className="sk sk-line" style={{ width: "62%" }} />
      <div className="sk-grid">
        <div className="sk sk-card" />
        <div className="sk sk-card" />
        <div className="sk sk-card" />
      </div>
    </div>
  );
}
