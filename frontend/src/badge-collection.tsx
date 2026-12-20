import { BadgeCard } from './badge-card';
import type { Badge } from './badges';

export function BadgeCollection({ badges, onOpen }: { badges: Badge[]; onOpen: (badge: Badge) => void }) {
  return (
    <div className="badge-collection-grid">
      {badges.map(badge => <BadgeCard key={badge.id} badge={badge} onOpen={() => onOpen(badge)} />)}
    </div>
  );
}
