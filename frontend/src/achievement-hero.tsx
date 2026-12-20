import { BadgeArtwork } from './badge-artwork';

export function AchievementHero() {
  return (
    <div className="achievement-hero">
      <div className="hero-content">
        <h1>Your Little Collection</h1>
        <p>Every connection, every meetup, every thoughtful gift deserves a little celebration.</p>
      </div>
      <div className="floating-badges" aria-hidden="true">
        <BadgeArtwork concept="first-connection" size={40} rarity="bronze" status="unlocked" />
        <BadgeArtwork concept="gift-master" size={40} rarity="gold" status="unlocked" />
        <BadgeArtwork concept="social-butterfly" size={40} rarity="gold" status="unlocked" />
      </div>
    </div>
  );
}
