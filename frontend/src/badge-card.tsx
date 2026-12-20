import { LockKeyhole } from 'lucide-react';
import { BadgeArtwork } from './badge-artwork';
import { BadgeProgress } from './badge-progress';
import type { Badge } from './badges';

export function BadgeCard({ badge, onOpen }: { badge: Badge; onOpen: () => void }) {
  const { name, description, rarity, status, progress, total, concept, secret } = badge;
  return (
    <article className={`badge-card ${status}`}>
      {status === 'locked' && <LockKeyhole className="badge-lock" size={18} aria-label="Locked" />}
      <BadgeArtwork concept={concept} size={80} rarity={rarity} status={status} secret={secret} />
      <h2 className="badge-name"><button type="button" onClick={onOpen}>{name}</button></h2>
      <p className="badge-desc">{description}</p>
      <span className={`rarity-badge ${rarity}`}>{rarity}</span>
      <BadgeProgress progress={progress} total={total} />
    </article>
  );
}
