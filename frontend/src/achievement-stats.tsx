import { Gift, MapPin, MessageCircle, Trophy } from 'lucide-react';

export interface AchievementStatsProps {
  badgesEarned: number;
  totalMatches: number;
  completedMeetups: number;
  giftsExchanged: number;
}

export function AchievementStats({ badgesEarned, totalMatches, completedMeetups, giftsExchanged }: AchievementStatsProps) {
  const stats = [
    { label: 'Badges earned', value: badgesEarned, Icon: Trophy },
    { label: 'Current matches', value: totalMatches, Icon: MessageCircle },
    { label: 'Meetups completed', value: completedMeetups, Icon: MapPin },
    { label: 'Verified swaps', value: giftsExchanged, Icon: Gift },
  ];

  return (
    <div className="achievement-stats">
      {stats.map(({ label, value, Icon }) => (
        <div key={label} className="stat-card">
          <div className="stat-icon"><Icon size={32} aria-hidden="true" /></div>
          <div className="stat-value">{value}</div>
          <div className="stat-label">{label}</div>
        </div>
      ))}
    </div>
  );
}
