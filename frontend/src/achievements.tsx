import { useEffect, useState } from 'react';
import type { Profile } from '../../backend/src/contracts';
import { AchievementHero } from './achievement-hero';
import { AchievementStats } from './achievement-stats';
import { api, configured } from './api';
import { BadgeCategoryFilter } from './badge-category-filter';
import { BadgeCollection } from './badge-collection';
import { BadgeDetailModal } from './badge-detail-modal';
import { getUserBadges, type Badge, type BadgeCategory } from './badges';
import { getLocalMatches, type MatchCard } from './local-store';
import { ProfileBadgeShowcase } from './profile-badge-showcase';

export function AchievementsPage({ profile, matchCount }: { profile: Profile | null; matchCount: number }) {
  const [matches, setMatches] = useState<MatchCard[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState<BadgeCategory>('all');
  const [openBadge, setOpenBadge] = useState<Badge>();

  useEffect(() => {
    if (!configured) { setMatches(getLocalMatches()); return; }
    const request = new AbortController();
    setError(false);
    api<MatchCard[]>('/matches', 'GET', undefined, request.signal)
      .then(setMatches)
      .catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [matchCount, attempt]);

  const badges = getUserBadges(profile, matches ?? []);
  const visible = category === 'all' ? badges : badges.filter(badge => badge.categories.includes(category));

  return (
    <section className="frost-page achievements-page">
      <AchievementHero />
      {error && <p className="error" role="alert">
        Your achievements couldn’t load. <button className="text-button" onClick={() => setAttempt(value => value + 1)}>Retry</button>
      </p>}
      {!matches && !error && <p className="muted" role="status">Loading achievements…</p>}
      {matches && <>
        <AchievementStats
          badgesEarned={badges.filter(badge => badge.status === 'unlocked').length}
          totalMatches={matches.length}
          completedMeetups={matches.filter(match => match.status === 'COMPLETED').length}
          giftsExchanged={profile?.verifiedSwaps ?? 0}
        />
        <div className="achievements-content">
          <ProfileBadgeShowcase badges={badges} />
          <BadgeCategoryFilter active={category} onSelect={setCategory} />
          <BadgeCollection badges={visible} onOpen={setOpenBadge} />
        </div>
      </>}
      {openBadge && <BadgeDetailModal badge={openBadge} onClose={() => setOpenBadge(undefined)} />}
    </section>
  );
}
