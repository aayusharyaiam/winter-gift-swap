import { VibeFields, VibeEditor } from './vibe';
import type { CampusLocation, VibeInput } from '../../backend/src/contracts';
import { requiredProfileDetailsInput } from '../../backend/src/validation';
import { suggestedCollege } from '../../backend/src/locations';
import { CampusLocationFields } from './campus-location';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { fetchAuthSession, signOut } from 'aws-amplify/auth';
import { ArrowLeft, ArrowRight, BookOpen, Compass, Gift, MapPin, MessageCircle, Trophy, UserRound } from 'lucide-react';
import { allowedDiscoverBudget, compatibleBudgets, categories, tiers, type BudgetTier, type DiscoverBudget, type Card, type Profile, type Wishlist } from '../../backend/src/contracts';
import { api, ApiError, configured } from './api';
import { AuthForm } from './auth';
import { Chat, ChatMeetup, MatchCelebrationModal, Matches } from './chat';
import { SwipeCard, type Direction } from './deck';
import { GiftfoldGuide } from './guide';
import {
  getLocalDeck,
  getLocalMatches,
  getLocalSession,
  saveLocalVibe,
  resetLocalDeck,
  saveLocalProfile,
  signOutLocal,
  swipeLocal,
  updateLocalBudget,
  updateLocalDetails,
} from './local-store';
import { PresenceHeartbeat } from './presence';
import { PendingMeetupFeedback } from './meetup-review';
import { AccountFaceCheck } from './account-face-check';
import { LockedMeetup } from './meetup';
import { PrivateSelfie } from './selfie';
import { ProfileCompletionGate, ProfilePage } from './profile';
import { WishlistActivity } from './wishlist-activity';
import { AchievementsPage } from './achievements';
import { NotificationCentre } from './notifications';
import { budgetLabels, WishlistBudget } from './budget';
import { LegalPage, legalPages } from './legal';
import './style.css';


const newGift = (): Wishlist[number] => ({ name: '', category: 'OTHER' });
const readError = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

function BrandWordmark() {
  return <span className="brand-wordmark">Giftfold</span>;
}

function Onboarding({ profile, onSave }: { profile: Profile | null; onSave: (profile: Profile) => void }) {
  const [wishlist, setWishlist] = useState<Wishlist>(profile?.wishlist ?? [newGift(), newGift(), newGift()]);
  const [age, setAge] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [interests, setInterests] = useState('');
  const [campusLocation, setCampusLocation] = useState<CampusLocation>({ state: '', city: '', college: '' });
  const [collegeSuggestion, setCollegeSuggestion] = useState<string>();
  const [step, setStep] = useState(1);
  const [vibe,setVibe] = useState<VibeInput>({version:1,answers:[0,0,0,0,0],hobbies:[]});
  const [tags,setTags] = useState('');
  const [confirmed, setConfirmed] = useState(Boolean(profile));
  const [saved, setSaved] = useState<Profile | null>(null);
  const [budget, setBudget] = useState<Profile['budgetTier']>(profile?.budgetTier ?? '300_700');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (profile) return;
    let active = true;
    async function suggest() {
      const email = configured ? (await fetchAuthSession()).tokens?.idToken?.payload.email : getLocalSession()?.email;
      if (active && typeof email === 'string') setCollegeSuggestion(suggestedCollege(email.split('@')[1] ?? ''));
    }
    void suggest().catch(() => {});
    return () => { active = false; };
  }, [profile?.userId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!profile && !saved && step === 1) {
      const result = requiredProfileDetailsInput.safeParse({ displayName, age: Number(age), interests, location: campusLocation });
      if (!result.success) { setError('Enter your name, age, and college. Choose a listed state and enter your city.'); return; }
      setError(''); setStep(2); return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (profile) {
        onSave(configured ? await api<Profile>('/profile', 'PUT', { wishlist }) : saveLocalProfile(wishlist, profile.budgetTier));
        setNotice('Wishlist saved.');
        return;
      }
      const details = requiredProfileDetailsInput.parse({ displayName, age: Number(age), interests, location: campusLocation });
      let confirmedProfile = saved;
      if (saved && tags) {
        if(configured) confirmedProfile = await api<Profile>('/profile/vibe','PUT',{...vibe,vibeTags:tags.split(',').map(x=>x.trim())});
        else confirmedProfile = saveLocalVibe({...vibe,vibeTags:tags.split(',').map(x=>x.trim())});
      }
      if (!configured) {
        if (confirmedProfile) {
          onSave(budget === confirmedProfile.budgetTier ? confirmedProfile : updateLocalBudget(budget));
        } else {
          const result = saveLocalProfile(wishlist, budget, Number(age), vibe);
          updateLocalDetails(details);
          setTags(result.vibeTags.join(','));
          setSaved(result);
          setBudget(result.budgetTier);
        }
        return;
      }

      if (confirmedProfile) {
        onSave(budget === confirmedProfile.budgetTier ? confirmedProfile : await api<Profile>('/profile/budget', 'PATCH', { budgetTier: budget }));
      } else {
        const result = await api<Profile>('/profile', 'PUT', { age: Number(age), details, wishlist, vibe });
        setTags(result.vibeTags.join(','));
        setSaved(result);
        setBudget(result.budgetTier);
      }
    } catch (cause) {
      setError(readError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="comic-card form-stack frost-form" onSubmit={save}>
      {!profile && <p className="step-label">Step {saved ? 3 : step} of 3</p>}
      <h1>{profile ? 'Wishlist' : saved ? 'Your gift budget' : 'Create your wishlist'}</h1>
      {saved ? (
        <>
          {saved.aiFallback && <p>Gift suggestions are unavailable right now. Choose the budget that fits you.</p>}
          {saved.vibeTags.length > 0 && <p className="notice">Vibes · {saved.vibeTags.join(', ')}</p>}
          {saved.surpriseIdeas.length > 0 && (
            <section>
              <h2>Surprise ideas</h2>
              <ul>
                {saved.surpriseIdeas.map((idea, index) => (
                  <li key={index}>{idea}</li>
                ))}
              </ul>
            </section>
          )}
          <label>Public tags (3–5, comma separated)<input required value={tags} onChange={e=>setTags(e.target.value)} /></label>
          <fieldset className="budget-options">
            <legend>Budget per gift</legend>
            {tiers.map(tier => (
              <label key={tier}>
                <input type="radio" name="budget" checked={budget === tier} onChange={() => setBudget(tier)} /> {budgetLabels[tier]}
              </label>
            ))}
          </fieldset>
        </>
      ) : !profile && step === 2 ? <VibeFields value={vibe} onChange={setVibe} /> : (
        <>
          <p className="muted">Campus members see your name, gifts and vibe tags on wishlist cards. Age, interests and campus location stay private.</p>
          {!profile && <>
          <label>Display name (shown on wishlists)<input required autoComplete="name" maxLength={60} value={displayName} onChange={event => setDisplayName(event.target.value)} /></label>
          <label>
            Age
            <input required type="number" min={18} max={100} value={age} onChange={event => setAge(event.target.value)} />
          </label>
          <label>Interests<textarea maxLength={200} value={interests} onChange={event => setInterests(event.target.value)} placeholder="Books, board games, campus cafés…" /></label>
          <CampusLocationFields required value={campusLocation} suggestion={collegeSuggestion} disabled={busy} onChange={setCampusLocation} />
          <label className="adult-check">
            <input required type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I confirm I am 18 or older
          </label>
          </>}
          {wishlist.map((gift, index) => (
            <fieldset key={index} className="form-stack">
              <legend>Gift {index + 1}</legend>
              <label>
                Gift name
                <input
                  required
                  value={gift.name}
                  maxLength={60}
                  placeholder="e.g. Paperback mystery, masala chai"
                  onChange={event =>
                    setWishlist(items => items.map((item, position) => (position === index ? { ...item, name: event.target.value } : item)))
                  }
                />
              </label>
              <label>
                Category
                <select
                  value={gift.category}
                  onChange={event =>
                    setWishlist(items =>
                      items.map((item, position) =>
                        position === index ? { ...item, category: event.target.value as Wishlist[number]['category'] } : item,
                      ),
                    )
                  }
                >
                  {categories.map(category => (
                    <option key={category} value={category}>
                      {category.toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() => setWishlist(items => (items.length === 3 ? [...items, newGift()] : items.slice(0, 3)))}
          >
            {wishlist.length === 3 ? 'Add a fourth gift' : 'Remove fourth gift'}
          </button>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!profile && !saved && step === 2 && <button type="button" className="button secondary" disabled={busy} onClick={() => setStep(1)}>Back to details and wishlist</button>}
      <button className="button primary" disabled={busy}>
        {busy ? 'Saving…' : saved ? 'Confirm tags and budget' : !profile && step === 1 ? 'Continue' : 'Save wishlist'}
      </button>
    </form>
  );
}

function Landing() {
  return (
    <section className="landing comic-card">
      <div className="landing-copy">
        <span className="campus-mark">
          <MapPin size={16} aria-hidden="true" /> BIT Patna campus exchange
        </span>
        <h1>Find your next gift swap.</h1>
        <p>
          A platonic, photo-free campus exchange. Share a wishlist, swipe in your budget, unlock private DM on a mutual match, and meet on campus to swap gifts!
        </p>
        <div className="feature-pills">
          <span className="feature-pill pill-orange">✓ Photo-Free</span>
          <span className="feature-pill pill-purple">✓ Campus email</span>
          <span className="feature-pill pill-green">✓ DM on Mutual Match</span>
          <span className="feature-pill pill-pink">✓ Public Meetup QR</span>
        </div>
      </div>
      <aside className="landing-art landing-signup">
        <div className="exchange-avatar"><Gift size={25} aria-hidden="true" /></div>
        <h2>Your next thoughtful exchange starts here.</h2>
        <ul>
          <li>Share three gifts you’d love to receive.</li>
          <li>Find a wishlist within your budget.</li>
          <li>Chat and agree on a campus meetup.</li>
        </ul>
        <Link className="button primary" to="/signup">Join Giftfold <ArrowRight size={17} aria-hidden="true" /></Link>
        <p>Already have an account? <Link to="/login">Sign in</Link></p>
      </aside>
      <div className="actions landing-actions">
        <Link className="button primary" to="/signup">
          Create an account <ArrowRight size={17} aria-hidden="true" />
        </Link>
        <Link className="button secondary" to="/login">
          Sign in
        </Link>
        <Link className="text-button" to="/preview">
          How it works
        </Link>
      </div>
    </section>
  );
}

function Deck({ budgetTier, onMatchCountChange }: { budgetTier: BudgetTier; onMatchCountChange?: () => void }) {
  const budget = budgetLabels[budgetTier];
  const [filter, setFilter] = useState<DiscoverBudget>(budgetTier);
  const [cards, setCards] = useState<Card[] | undefined>(() => (configured ? undefined : resetLocalDeck()));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [celebration, setCelebration] = useState<{ matchId: string; title: string; vibeTags: string[] } | null>(null);
  const focusAfterChoice = useRef<string>();
  const feed = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!allowedDiscoverBudget(budgetTier, filter)) { setFilter(budgetTier); return; }
    setError(''); setNotice('');
    if (!configured) {
      setCards(resetLocalDeck(filter));
      return;
    }
    setCards(undefined);
    const request = new AbortController();
    void api<Card[]>('/deck?budgetTier=' + encodeURIComponent(filter), 'GET', undefined, request.signal)
      .then(setCards)
      .catch(cause => {
        if (!request.signal.aborted) setError(readError(cause));
      });
    return () => request.abort();
  }, [attempt, filter, budgetTier]);

  useEffect(() => {
    if (!focusAfterChoice.current) return;
    const next = Array.from(feed.current?.querySelectorAll<HTMLElement>('[data-wishlist]') ?? []).find(
      item => item.dataset.wishlist === focusAfterChoice.current,
    );
    (next?.querySelector<HTMLElement>('article') ?? feed.current)?.focus();
    focusAfterChoice.current = undefined;
  }, [cards]);

  async function choose(card: Card, direction: Direction, keyboard: boolean) {
    if (!configured) {
      const res = swipeLocal(card.userId, direction);
      setCards(getLocalDeck(filter));
      if (res.matched && res.match) {
        onMatchCountChange?.();
        setCelebration({
          matchId: res.match.matchId,
          title: card.wishlist[0]?.name ?? 'Swap partner',
          vibeTags: card.vibeTags,
        });
      } else {
        setNotice(direction === 'RIGHT' ? 'Exchange request sent.' : 'Wishlist passed.');
      }
      return;
    }

    const result = await api<{ matched: boolean; matchId?: string; demo?: boolean }>('/swipes', 'POST', { targetId: card.userId, direction });
    if (result.matched && result.matchId) {
      onMatchCountChange?.();
      setCelebration({
        matchId: result.matchId,
        title: card.wishlist[0]?.name ?? 'Swap partner',
        vibeTags: card.vibeTags,
      });
    }
    if (keyboard) {
      const position = cards?.findIndex(item => item.userId === card.userId) ?? -1;
      focusAfterChoice.current = cards?.[position + 1]?.userId ?? cards?.[position - 1]?.userId ?? 'end';
    }
    setCards(current => current?.filter(item => item.userId !== card.userId));
    setNotice(direction === 'RIGHT' ? (result.demo ? 'AI demo wishlist saved.' : 'Exchange request sent.') : 'Wishlist passed.');
  }

  return (
    <section className="deck-view">
      <header className="feed-header">
        <div>
          <h1>Discover</h1>
          <p>Campus wishlists · Swipe right to match & unlock DM</p>
        </div>
        <span className="budget-chip">{budget}</span>
      </header>
      <div className="discover-filters">
        <label>Price range per gift
          <select value={filter} onChange={event => setFilter(event.target.value as DiscoverBudget)}>
            <option value="ALL">All ranges within my budget</option>
            {tiers.filter(tier => allowedDiscoverBudget(budgetTier, tier)).map(tier => <option key={tier} value={tier}>{budgetLabels[tier]}</option>)}
          </select>
        </label>
        <p className="muted">Limited by your wishlist budget: {budget}. Browsing a range does not change your saved budget.</p>
      </div>
      <div className="deck-interactions feed" ref={feed} tabIndex={-1}>
        {cards && cards.length > 0 && <div className="wishlist-deck">
          <p className="deck-remaining">{cards.length} {cards.length === 1 ? 'wishlist' : 'wishlists'} in your deck</p>
          {cards.slice(1, 3).reverse().map((card, index, behind) => <div key={card.userId}
            className={'deck-underlay deck-underlay-' + (behind.length - index)} aria-hidden="true" />)}
          <div className="deck-front" key={cards[0].userId} data-wishlist={cards[0].userId}>
            <SwipeCard card={cards[0]} budget={budgetLabels[cards[0].budgetTier ?? budgetTier]}
              requestAllowed={Boolean(cards[0].isDemo || compatibleBudgets(cards[0].budgetTier ?? budgetTier, budgetTier))}
              onChoose={(direction, keyboard) => choose(cards[0], direction, keyboard)} />
          </div>
        </div>}
        {cards?.length === 0 && (
          <div className="comic-card deck-empty">
            <Gift size={28} aria-hidden="true" />
            <h2>You’re caught up!</h2>
            <p className="muted">Reload for more AI demo wishlists and available campus profiles, including people you passed or unmatched.</p>
            <div className="actions">
              <Link className="button primary" to="/matches">
                <MessageCircle size={17} /> Open Matches & DMs
              </Link>
              <button className="button secondary" onClick={() => {
                setCards(configured ? undefined : resetLocalDeck(filter));
                setNotice('');
                setError('');
                setAttempt(value => value + 1);
              }}>Reload Discover</button>
            </div>
          </div>
        )}
        {!cards && !error && (
          <p className="comic-card" role="status">
            Loading wishlists…
          </p>
        )}
        {error && (
          <div className="comic-card">
            <p role="alert" className="error">
              {error}
            </p>
            <button
              className="button secondary"
              onClick={() => {
                setError('');
                setAttempt(value => value + 1);
              }}
            >
              Retry wishlists
            </button>
          </div>
        )}
      </div>
      <p className="feed-status" role="status">
        {notice}
      </p>
      {celebration && (
        <MatchCelebrationModal
          matchId={celebration.matchId}
          partnerTitle={celebration.title}
          vibeTags={celebration.vibeTags}
          onClose={() => setCelebration(null)}
        />
      )}
    </section>
  );
}

function App() {
  const location = useLocation();
  const legalPath = Object.hasOwn(legalPages, location.pathname) ? location.pathname as keyof typeof legalPages : undefined;
  const [actor, setActor] = useState<string>();
  const [faceStatus, setFaceStatus] = useState<{ verified: boolean; email: string }>();
  const [profile, setProfile] = useState<Profile | null>();
  const [matchCount, setMatchCount] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const { pathname, state: routeState } = useLocation();
  const inThread = /^\/chat\//.test(pathname);
  const selfieReturn = typeof routeState?.from === 'string' && /^\/lock\/[^/]+$/.test(routeState.from) ? routeState.from : undefined;

  async function load() {
    try {
      setError('');
      if (!configured) {
        const local = getLocalSession();
        if (local) {
          setActor(local.actor);
          setProfile(local.profile);
          setMatchCount(local.matches.length);
        } else {
          setActor(undefined);
          setProfile(undefined);
          setMatchCount(0);
        }
        return;
      }

      const session = await fetchAuthSession();
      const subject = session.tokens?.idToken?.payload.sub;
      if (!subject) return;
      setActor(subject);
      const face = await api<{ verified: boolean; email: string }>('/account/face-check');
      setFaceStatus(face);
      if (!face.verified) return;
      try {
        setProfile(await api<Profile>('/profile'));
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) setProfile(null);
        else throw cause;
      }
    } catch (cause) {
      setError(readError(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleSignOut() {
    try {
      if (!configured) {
        signOutLocal();
      } else {
        await signOut();
      }
      setActor(undefined);
      setFaceStatus(undefined);
      setProfile(undefined);
      setMatchCount(0);
      navigate('/login');
    } catch (cause) {
      setError(readError(cause));
    }
  }

  return (
    <>
      <div className="polka-bg" aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to={actor ? '/deck' : '/'}>
            <span className="brand-badge">
              <Gift size={18} aria-hidden="true" />
            </span>
            <BrandWordmark />
          </Link>
          <div className="topbar-actions">
            {actor && configured && profile && faceStatus?.verified && <NotificationCentre key={actor} actor={actor} />}
            {actor ? (
              <button className="button secondary compact-btn" onClick={handleSignOut}>
                Sign out
              </button>
            ) : (
              <div className="actions">
                <Link className="button secondary compact-btn" to="/login">
                  Sign in
                </Link>
                <Link className="button primary compact-btn" to="/signup">
                  Sign up
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>
      <main className={profile ? 'frost-page signed-in-page' + (inThread ? ' thread-page' : '') : 'frost-page'}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {legalPath ? <LegalPage path={legalPath} /> : loading ? (
          <p className="comic-card" role="status">
            Checking your session…
          </p>
        ) : !actor ? (
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route
              path="/login"
              element={
                <AuthForm
                  key="/login"
                  initialStage="signin"
                  onReady={async () => {
                    await load();
                    navigate('/deck');
                  }}
                />
              }
            />
            <Route
              path="/signup"
              element={
                <AuthForm
                  key="/signup"
                  initialStage="signup"
                  onReady={async () => {
                    await load();
                    navigate('/onboarding');
                  }}
                />
              }
            />
            <Route path="/preview" element={<GiftfoldGuide onComplete={() => navigate('/signup')} finishLabel="Create account & swap" />} />
            <Route path="*" element={<Navigate replace to="/" />} />
          </Routes>
        ) : configured && !faceStatus ? (
          <button className="button secondary" onClick={() => void load()}>Retry account verification</button>
        ) : configured && faceStatus && !faceStatus.verified ? (
          <AccountFaceCheck email={faceStatus.email} onComplete={load} />
        ) : (
          profile !== undefined && (
            <ProfileCompletionGate key={profile?.userId ?? actor} profile={profile} onSignOut={() => void handleSignOut()}>
              {profile && (
                <nav className="frost-nav" aria-label="Giftfold">
                  <NavLink to="/deck">
                    <Compass size={19} /> Discover
                  </NavLink>
                  <NavLink to="/matches" className={/^\/(chat|lock)\//.test(pathname) ? 'active-section' : undefined}>
                    <MessageCircle size={19} /> Match
                    {(configured ? matchCount : getLocalMatches().length) > 0 && (
                      <span className="nav-badge">{configured ? matchCount : getLocalMatches().length}</span>
                    )}
                  </NavLink>
                  <NavLink to="/achievements">
                    <Trophy size={19} /> Badges
                  </NavLink>
                  <NavLink to="/wishlist"><Gift size={19} /> Wishlist</NavLink>
                  <NavLink to="/guide">
                    <BookOpen size={19} /> Guide
                  </NavLink>
                  <NavLink to="/profile"><UserRound size={19} /> Profile</NavLink>
                </nav>
              )}
              <Routes>
                <Route
                  path="/guide"
                  element={
                    <GiftfoldGuide
                      onComplete={() => navigate(profile ? '/deck' : '/onboarding')}
                      finishLabel={profile ? 'Back to wishlists' : 'Create my wishlist'}
                    />
                  }
                />
                <Route
                  path="/achievements"
                  element={
                    profile ? <AchievementsPage
                      profile={profile}
                      matchCount={configured ? matchCount : getLocalMatches().length}
                    /> : <Navigate replace to="/onboarding" />
                  }
                />
                <Route
                  path="/onboarding"
                  element={
                    profile ? <Navigate replace to="/profile/wishlist" /> : <Onboarding
                      profile={null}
                      onSave={value => {
                        setProfile(value);
                        navigate('/deck');
                      }}
                    />
                  }
                />
                <Route
                  path="/selfie"
                  element={
                    profile ? (
                      <PrivateSelfie returnToMeetup={Boolean(selfieReturn)} onContinue={() => navigate(selfieReturn ?? '/deck')} />
                    ) : (
                      <Navigate replace to="/guide" />
                    )
                  }
                />
                <Route
                  path="/deck"
                  element={
                    profile ? (
                      !profile.vibeComplete ? <VibeEditor onSave={setProfile} /> : <Deck
                        budgetTier={profile.budgetTier}
                        onMatchCountChange={() => setMatchCount(c => c + 1)}
                      />
                    ) : (
                      <Navigate replace to="/onboarding" />
                    )
                  }
                />
                <Route path="/profile/vibe" element={<VibeEditor onSave={setProfile} />} />
                <Route path="/profile" element={profile ? <ProfilePage profile={profile} /> : <Navigate replace to="/onboarding" />} />
                <Route path="/wishlist/*" element={profile ? <WishlistActivity actor={actor} /> : <Navigate replace to="/onboarding" />} />
                <Route path="/profile/wishlist" element={profile ? (
                  <section className="frost-form form-stack wishlist-page">
                    <Link className="button secondary page-back" to="/profile"><ArrowLeft size={17} aria-hidden="true" /> Back to profile</Link>
                    <div className="profile-columns">
                      <Onboarding profile={profile} onSave={setProfile} />
                      <WishlistBudget profile={profile} onBudgetChange={setProfile} />
                    </div>
                  </section>
                ) : <Navigate replace to="/onboarding" />} />
                <Route path="/matches" element={profile ? <Matches /> : <Navigate replace to="/onboarding" />} />
                <Route path="/chat/:matchId" element={profile ? <Chat actor={actor} /> : <Navigate replace to="/onboarding" />} />
                <Route path="/chat/:matchId/meetup" element={profile ? <ChatMeetup actor={actor} /> : <Navigate replace to="/onboarding" />} />
                <Route path="/lock/:lockId" element={profile ? <LockedMeetup actor={actor} /> : <Navigate replace to="/onboarding" />} />
                <Route path="*" element={<Navigate replace to={profile ? '/deck' : '/onboarding'} />} />
              </Routes>
              {configured && profile && <><PresenceHeartbeat key={'presence-' + actor} /><PendingMeetupFeedback key={actor} /></>}
            </ProfileCompletionGate>
          )
        )}
      </main>
      <footer className="frost-page"><nav aria-label="Legal">{Object.entries(legalPages).map(([path, page]) => <Link key={path} to={path} style={{ marginRight: '1rem' }}>{page.title}</Link>)}</nav>
        <p className="muted">Device location is checked only when you tap I’m Here and is never stored.</p>
      </footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
