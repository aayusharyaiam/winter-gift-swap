export function BadgeProgress({ progress, total }: { progress: number; total: number }) {
  return (
    <div className="badge-progress">
      <div className="badge-track" role="progressbar" aria-label="Badge progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={total}>
        <div className="badge-track-filled" style={{ width: `${(progress / total) * 100}%` }} />
      </div>
      <span className="progress-text">{progress}/{total}</span>
    </div>
  );
}
