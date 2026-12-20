import { BadgeArtwork } from './badge-artwork';
import type { Badge } from './badges';

export function ProfileBadgeShowcase({ badges }: { badges: Badge[] }) {
  const featured = badges.filter(badge => badge.status === 'unlocked').slice(0, 5);
  if (!featured.length) return null;

  return (
    <section className="profile-badge-showcase">
      <h2>My achievements</h2>
      <div className="showcase-grid">
        {featured.map(badge => (
          <div key={badge.id} className="showcase-badge">
            <BadgeArtwork concept={badge.concept} size={48} rarity={badge.rarity} status={badge.status} />
            <span>{badge.name}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
