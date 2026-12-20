import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { BadgeArtwork } from './badge-artwork';
import { BadgeProgress } from './badge-progress';
import type { Badge } from './badges';

export function BadgeDetailModal({ badge, onClose }: { badge: Badge; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { name, description, rarity, status, progress, total, criteria, concept, secret } = badge;

  // The native dialog handles focus, Escape and the inert background.
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="badge-detail-modal" aria-labelledby="badge-detail-name" onClose={onClose}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="badge-detail-content">
        <button type="button" className="badge-detail-close" onClick={() => dialog.current?.close()} aria-label="Close">
          <X size={24} aria-hidden="true" />
        </button>
        <BadgeArtwork concept={concept} size={128} rarity={rarity} status={status} secret={secret} />
        <h2 id="badge-detail-name" className="badge-detail-name">{name}</h2>
        <p className="badge-desc">{description}</p>
        <span className={`rarity-badge ${rarity}`}>{rarity}</span>
        <p className="badge-detail-criteria"><strong>How to earn it:</strong> {criteria}</p>
        <BadgeProgress progress={progress} total={total} />
      </div>
    </dialog>
  );
}
