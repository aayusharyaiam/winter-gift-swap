import type { AppNotification } from '../../backend/src/contracts';
import { displayMeetupTime } from './meetup-time';

export type NotificationView = { title: string; description: string; href: string; action: string };

export function notificationView({ kind, matchId, spotName, meetupTime }: AppNotification): NotificationView {
  const plan = [spotName, meetupTime && displayMeetupTime(meetupTime)].filter(Boolean).join(' · ');
  const meetup = { description: plan, href: `/chat/${matchId}/meetup`, action: 'View meetup' };
  switch (kind) {
    case 'REQUEST_RECEIVED': return { title: 'New wishlist request', description: 'Someone wants to exchange gifts with you.', href: '/wishlist/requests', action: 'View requests' };
    case 'REQUEST_ACCEPTED': return { title: 'Your request was accepted', description: 'Your private DM is ready. Say hello and plan your exchange.', href: '/chat/' + matchId, action: 'Open chat' };
    case 'MEETUP_PROPOSED': return { ...meetup, title: 'New meetup proposal' };
    case 'MEETUP_CONFIRMED': return { ...meetup, title: 'Meetup confirmed' };
    case 'MEETUP_REJECTED': return { ...meetup, title: 'Meetup declined', href: '/chat/' + matchId, action: 'Open chat' };
    case 'MEETUP_CANCELLED': return { ...meetup, title: 'Meetup proposal cancelled', href: '/chat/' + matchId, action: 'Open chat' };
  }
}

/** One popup for everything unread since the last popup: full details for one, a summary for several. */
export function batchNotice(rows: AppNotification[], after: string) {
  const fresh = rows.filter(row => !row.read && row.createdAt > after);
  if (!fresh.length) return undefined;
  const latest = fresh.reduce((max, row) => row.createdAt > max ? row.createdAt : max, '');
  if (fresh.length === 1) return { ...notificationView(fresh[0]), ids: [fresh[0].id], latest };
  return { title: `${fresh.length} new notifications`, description: notificationView(fresh[0]).title + ' and more.', href: undefined, action: 'View all', ids: fresh.map(row => row.id), latest };
}
