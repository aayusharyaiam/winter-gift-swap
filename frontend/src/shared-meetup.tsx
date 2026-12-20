import { Search } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { CalendarClock, Check, MapPin } from 'lucide-react';
import type { Match, MeetupDraft, MeetupState, Spot } from '../../backend/src/contracts';
import presets from '../../backend/src/spots.json';
import { api, ApiError } from './api';
import { MeetupMap } from './meetup-map';
import { displayMeetupTime, earliestMeetupTime, meetupTimeInput, verifiedMeetupTime } from './meetup-time';

type Edit = { spot?: Spot; meetupTime?: string; demoMode?: boolean };

export function SharedMeetup({ actor, match, state, apply, onLater }: {
  actor: string; match: Match; state: MeetupState; apply: (state: MeetupState) => void; onLater: () => void;
}) {
  const { draft, lockId } = state;
  const path = '/matches/' + match.matchId;
  const locked = Boolean(lockId || match.activeLockId || match.status !== 'CHATTING');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Spot[]>();
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const lastQuery = useRef('');
  const [reviewed, setReviewed] = useState<number>();
  const [editing, setEditing] = useState<{ revision: number; spot: Spot; time: string }>();
  const validTime = editing && verifiedMeetupTime(editing.time);
  const changed = editing && (validTime !== draft.meetupTime ||
    (['spotName', 'spotAddress', 'spotLat', 'spotLng'] as const).some(field => editing.spot[field] !== draft[field]));
  const stale = editing && editing.revision !== draft.revision;
  function editProposal() {
    setEditing({ revision: draft.revision, spot: draft, time: draft.meetupTime ? meetupTimeInput(new Date(draft.meetupTime)) : '' });
    setReviewed(undefined);
  }
  function selectSpot(spot: Spot) {
    setEditing(current => current && { ...current, spot });
  }
  const mine = actor === match.userA ? draft.userAConfirmed : draft.userBConfirmed;
  const theirs = actor === match.userA ? draft.userBConfirmed : draft.userAConfirmed;

  async function change(revision: number, edit?: Edit, reject = false) {
    if (inFlight.current || locked || revision !== draft.revision) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      apply(await api<MeetupState>(path + (reject ? '/meetup/reject' : edit ? '/meetup' : '/meetup/confirm'), edit ? 'PATCH' : 'POST',
        { ...edit, revision }));
      setEditing(undefined);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setReviewed(undefined);
        try { apply(await api<MeetupState>(path + '/meetup')); } catch { /* Chat polling will retry. */ }
      }
      setError(cause instanceof Error ? cause.message : 'Try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function search(text: string) {
    if (!text || searching) return;
    lastQuery.current = text;
    setSearching(true);
    setResults(undefined);
    setSearchError('');
    try { setResults(await api<Spot[]>(path + '/places?q=' + encodeURIComponent(text))); }
    catch (cause) { setSearchError(cause instanceof Error ? cause.message : 'Place search failed.'); }
    finally { setSearching(false); }
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    void search(query.trim());
  }

  return <section id="shared-meetup" tabIndex={-1} className="form-stack frost-proposal meetup-planner" aria-label="Shared meetup">
    <h2>{locked ? 'Confirmed meetup' : editing ? 'Suggest a meetup' : 'Meetup proposal'}</h2>
    {!locked && editing && <>
      <p>Choose a public venue and a time. Sending it counts as your acceptance, so the meetup is set once your partner accepts.</p>
      <form className="composer" onSubmit={submitSearch}>
        <label>Search near BIT Patna
          <input value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Place, address, or category" />
        </label>
        <button className="button secondary" aria-label={searching ? 'Searching places' : 'Search places'} title="Search places" disabled={searching || !query.trim()}><Search size={18} aria-hidden="true" /></button>
      </form>
      {searchError && <div>
        <p role="alert" className="error">{searchError}</p>
        <button className="button secondary" onClick={() => void search(lastQuery.current)}>Retry search</button>
      </div>}
      {results && (results.length ? <ul>
        {results.map((spot, index) => <li key={index}>
          <button className="text-button" disabled={busy} onClick={() => selectSpot(spot)}>{spot.spotName} · {spot.spotAddress}</button>
        </li>)}
      </ul> : <p role="status">No places found.</p>)}
      <label>Venue shortcuts
        <select value="" disabled={busy} onChange={event => selectSpot(presets[Number(event.target.value)])}>
          <option value="" disabled>Choose a preset</option>
          {presets.map((spot, index) => <option key={spot.spotName} value={index}>{spot.spotName}</option>)}
        </select>
      </label>
      <p className="muted">You can also tap the map or drag the pin to choose a meeting point.</p>
    </>}
    <MeetupMap spot={!locked && editing ? editing.spot : draft} onPin={!locked && editing && !busy ? selectSpot : undefined} />
    <div className="venue-summary">
      <MapPin size={20} aria-hidden="true" />
      <div><strong>{(!locked && editing ? editing.spot : draft).spotName}</strong>
        <p>{(!locked && editing ? editing.spot : draft).spotAddress}</p></div>
    </div>
    {!locked && editing ? <>
      <form className="form-stack" onSubmit={event => {
        event.preventDefault();
        if (validTime && changed && !stale) {
          const { spotName, spotAddress, spotLat, spotLng } = editing.spot;
          void change(editing.revision, { spot: { spotName, spotAddress, spotLat, spotLng }, meetupTime: validTime });
        }
      }}>
        <label>Meetup date and time (IST)
          <input type="datetime-local" min={earliestMeetupTime()} required value={editing.time}
            onChange={event => setEditing({ ...editing, time: event.target.value })} />
        </label>
        {stale && <p className="notice" role="status">A newer proposal arrived. Review it before suggesting changes.</p>}
        <div className="actions">
          {!stale && <button className="button primary" disabled={busy || !validTime || !changed}>{busy ? 'Sending…' : 'Send proposal'}</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(undefined)}>{stale ? 'View latest proposal' : 'Cancel changes'}</button>
        </div>
      </form>
    </> : <>
      <div className="venue-summary"><CalendarClock size={20} aria-hidden="true" />
        <p>{draft.meetupTime ? <time dateTime={draft.meetupTime}>{displayMeetupTime(draft.meetupTime)}</time> : 'No time proposed yet'}</p>
      </div>
      {!locked && <>
        {import.meta.env.VITE_DEMO_MODE_ENABLED === 'true' && <label className="adult-check">
          <input type="checkbox" disabled={busy} checked={draft.demoMode} onChange={event => void change(draft.revision, { demoMode: event.target.checked })} />
          Demo mode for this meetup
        </label>}
        {draft.meetupTime && <ul className="confirmation-status" aria-label="Confirmations" aria-live="polite">
          <li>{mine && <Check size={16} aria-hidden="true" />} You · {mine ? 'Confirmed' : 'Pending'}</li>
          <li>{theirs && <Check size={16} aria-hidden="true" />} Partner · {theirs ? 'Confirmed' : 'Pending'}</li>
        </ul>}
        {mine && !theirs && <p>Waiting for your partner. You can return to chat in the meantime.</p>}
        {!mine && reviewed === draft.revision && <p>Check the pin and time above before confirming.</p>}
        <div className="actions">
          {!mine && draft.meetupTime && (reviewed === draft.revision
            ? <button className="button primary" disabled={busy || Date.parse(draft.meetupTime) <= Date.now()} onClick={() => void change(reviewed)}>{busy ? 'Confirming…' : 'Confirm this proposal'}</button>
            : <button className="button primary" disabled={busy || Date.parse(draft.meetupTime) <= Date.now()} onClick={() => setReviewed(draft.revision)}>Review to confirm</button>)}
          <button type="button" className={'button ' + (draft.meetupTime ? 'secondary' : 'primary')} disabled={busy} onClick={editProposal}>{draft.meetupTime ? 'Suggest a change' : 'Propose a venue and time'}</button>
          {draft.meetupTime && <button type="button" className="button secondary" disabled={busy} onClick={() => void change(draft.revision, undefined, true)}>{mine ? 'Cancel proposal' : 'Reject proposal'}</button>}
          <button type="button" className="text-button" disabled={busy} onClick={() => { setReviewed(undefined); onLater(); }}>Reply later</button>
        </div>
      </>}
    </>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
