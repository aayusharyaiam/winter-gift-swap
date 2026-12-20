import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { BadgeCheck, BookOpen, Cookie, Gamepad2, Gift, HeartHandshake, Lamp, Laptop, Pencil, Shirt, Sparkles, X } from 'lucide-react';
import { UserBadge } from './presence';
import { demoName } from './demo-names';
import type { Card, Wishlist } from '../../backend/src/contracts';
import { Link } from 'react-router-dom';

export type Direction = 'LEFT' | 'RIGHT';
type Drag = { id: number; startX: number; startY: number; x: number; y: number; horizontal: boolean };

const icons: Record<Wishlist[number]['category'], typeof Gift> = {
  BOOKS: BookOpen, STATIONERY: Pencil, SNACKS: Cookie, TECH: Laptop, WINTERWEAR: Shirt,
  BEAUTY: Sparkles, GAMES: Gamepad2, DECOR: Lamp, OTHER: Gift,
};

const transform = (x: number, y: number, tilt: number) => `translate3d(${x}px, ${y}px, 0) rotate(${tilt}deg)`;
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

export function SwipeCard({ card, budget, requestAllowed = true, focusOnMount = false, practice = false, onChoose }: {
  card: Card; budget: string; requestAllowed?: boolean; focusOnMount?: boolean; practice?: boolean; onChoose: (direction: Direction, keyboard: boolean) => Promise<void>;
}) {
  const instructions = useId();
  const element = useRef<HTMLDivElement>(null);
  const like = useRef<HTMLSpanElement>(null);
  const pass = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag>();
  const frame = useRef(0);
  const motion = useRef<Animation>();
  const painted = useRef({ x: 0, y: 0, tilt: 0 });
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (focusOnMount) element.current?.querySelector<HTMLElement>('article')?.focus({ preventScroll: true });
    return () => {
      cancelAnimationFrame(frame.current);
      motion.current?.cancel();
    };
  }, [focusOnMount]);

  function paint(x: number, y: number, tilt: number) {
    painted.current = { x, y, tilt };
    if (element.current) {
      element.current.style.transform = transform(x, y, tilt);
      const strength = Math.min(1, Math.abs(x) / 95);
      element.current.style.setProperty('--swipe-accept', String(x > 0 ? strength * .24 : 0));
      element.current.style.setProperty('--swipe-reject', String(x < 0 ? strength * .24 : 0));
    }
    const strength = Math.min(1, Math.abs(x) / 95);
    if (like.current) like.current.style.opacity = String(x > 0 ? strength : 0);
    if (pass.current) pass.current.style.opacity = String(x < 0 ? strength : 0);
  }

  function animate(x: number, tilt: number, duration: number, exit = false) {
    const node = element.current;
    if (!node) return Promise.resolve();
    motion.current?.cancel();
    const from = painted.current;
    const end = transform(x, exit ? -12 : 0, tilt);
    if (motionPreference.matches) {
      paint(exit ? x : 0, 0, 0);
      node.style.transform = 'none';
      return Promise.resolve();
    }
    paint(x, exit ? -12 : 0, tilt);
    if (exit) node.style.opacity = '0';
    const animation = node.animate([
      { transform: transform(from.x, from.y, from.tilt), opacity: 1 },
      { transform: end, opacity: exit ? 0 : 1 },
    ], { duration, easing: exit ? 'cubic-bezier(.25,.75,.25,1)' : 'cubic-bezier(.2,.8,.25,1)' });
    motion.current = animation;
    return animation.finished.then(() => {}, () => {});
  }

  async function choose(direction: Direction, keyboard = false) {
    if (pending.current) return;
    if (direction === 'RIGHT' && !requestAllowed) {
      setError('Your gift budgets differ. Update your wishlist budget before requesting this exchange.');
      paint(0, 0, 0);
      return;
    }
    pending.current = true;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    setBusy(true);
    setError('');
    const sign = direction === 'RIGHT' ? 1 : -1;
    const finished = animate(sign * (element.current?.offsetWidth ?? 420) * 1.15, sign * 12, 230, true);
    try {
      await finished;
      await onChoose(direction, keyboard);
    } catch (cause) {
      if (element.current) element.current.style.opacity = '1';
      paint(0, 0, 0);
      setError(cause instanceof Error ? cause.message : 'Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function begin(event: PointerEvent<HTMLElement>) {
    if (pending.current || !event.isPrimary || event.button !== 0) return;
    motion.current?.cancel();
    paint(0, 0, 0);
    drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: 0, y: 0, horizontal: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    gesture.x = event.clientX - gesture.startX;
    gesture.y = event.clientY - gesture.startY;
    if (!gesture.horizontal) {
      if (Math.abs(gesture.x) < 8 || Math.abs(gesture.x) <= Math.abs(gesture.y)) return;
      gesture.horizontal = true;
    }
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (drag.current !== gesture) return;
      const x = Math.max(-195, Math.min(195, gesture.x));
      if (!motionPreference.matches) paint(x, gesture.y * .12, x * .045);
      else {
        paint(x, 0, 0);
        if (element.current) element.current.style.transform = 'none';
      }
    });
  }

  function release(event: PointerEvent<HTMLElement>, cancelled = false) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    drag.current = undefined;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const x = event.clientX - gesture.startX;
    const y = event.clientY - gesture.startY;
    if (!cancelled && Math.abs(x) >= 72 && Math.abs(x) > Math.abs(y)) void choose(x > 0 ? 'RIGHT' : 'LEFT');
    else void animate(0, 0, 190);
  }

  return <div ref={element} className="swipe-surface">
    <div className="deck-stack">
      <article className="swipe-card" tabIndex={0} aria-label="Wishlist card" aria-describedby={instructions}
        onPointerDown={begin} onPointerMove={move} onPointerUp={release}
        onPointerCancel={event => release(event, true)} onLostPointerCapture={event => release(event, true)}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          if (!event.repeat) void choose(event.key === 'ArrowRight' ? 'RIGHT' : 'LEFT', true);
        }}>
        <header className="wishlist-header">
          <span className="exchange-avatar"><Gift size={20} aria-hidden="true" /></span>
          <div><h2>{card.isDemo ? demoName(card.userId) + '’s wishlist' : card.displayName?.trim() ? card.displayName.trim() + '’s wishlist' : 'Campus wishlist'}</h2><div className="card-meta">
            {card.isDemo ? <span>Practice exchange</span> : <><BadgeCheck size={14} /> Campus verified</>} <span>{budget}</span></div>
            <UserBadge userId={card.userId} isDemo={card.isDemo} /></div>
        </header>
        <ul className="gift-list">{card.wishlist.map((item, index) => {
          const Icon = icons[item.category];
          return <li key={index}><span className="gift-icon"><Icon size={19} aria-hidden="true" /></span><strong>{item.name}</strong></li>;
        })}</ul>
        {card.vibeTags.length > 0 && <div className="tag-list">{card.vibeTags.map((tag, index) => <span key={index}>{tag}</span>)}</div>}
        {card.sharedInterests?.map(text => <p key={text}>{text}</p>)}
        {Boolean(card.reviewSummary?.count) && <div className="community-summary">
          <strong>{card.reviewSummary!.averageRating}/5</strong> from {card.reviewSummary!.count} meetup {card.reviewSummary!.count === 1 ? 'partner' : 'partners'}
          <p>Partners described the energy as {card.reviewSummary!.vibeTags.join(', ').toLowerCase()}.</p>
        </div>}
        {card.isDemo ? <p className="muted demo-description">A fictional demo profile for exploring gift ideas.</p>
          : <div className="reputation"><BadgeCheck size={15} /> {card.repScore} reputation{card.verifiedSwapper && ' · Verified Swapper'}</div>}
        <span ref={pass} className="gesture-stamp stamp-pass" aria-hidden="true">Pass</span>
        <span ref={like} className="gesture-stamp stamp-like" aria-hidden="true">{card.isDemo ? 'Saved' : 'Exchange'}</span>
      </article>
    </div>
    <div className="swipe-actions">
      <button className="button secondary" disabled={busy} onClick={() => void choose('LEFT', true)}><X size={18} /> Pass</button>
      {requestAllowed ? <button className="button primary" disabled={busy} onClick={() => void choose('RIGHT', true)}><HeartHandshake size={18} /> {card.isDemo && !practice ? 'Save demo wishlist' : 'Request exchange'}</button>
        : <Link className="button secondary" to="/profile/wishlist">Adjust my budget to exchange</Link>}
    </div>
    <p id={instructions} className="sr-only">Use left arrow to pass. {requestAllowed ? 'Use right arrow to request an exchange.' : 'Update your wishlist budget before requesting this exchange.'}</p>
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
