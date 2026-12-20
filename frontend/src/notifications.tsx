import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import type { AppNotification } from '../../backend/src/contracts';
import { api } from './api';
import { batchNotice, notificationView } from './notification-state';

export function NotificationCentre({ actor }: { actor: string }) {
  const [rows, setRows] = useState<AppNotification[]>();
  const [popup, setPopup] = useState<ReturnType<typeof batchNotice>>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const version = useRef(0);
  const shown = useRef('');
  const storageKey = 'giftfold:notifications:v1:' + actor;

  const check = useCallback(async (signal?: AbortSignal) => {
    const started = ++version.current;
    const next = await api<AppNotification[]>('/notifications', 'GET', undefined, signal);
    // A newer poll or a clear made while this was loading wins.
    if (signal?.aborted || started !== version.current) return;
    next.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    setRows(next);
    setSelected(current => current.filter(id => next.some(row => row.id === id)));
    try { const saved = localStorage.getItem(storageKey) ?? ''; if (saved > shown.current) shown.current = saved; } catch { /* Keep the in-memory marker. */ }
    const notice = batchNotice(next, shown.current);
    if (!notice) return;
    shown.current = notice.latest;
    try { localStorage.setItem(storageKey, notice.latest); } catch { /* Popups stay deduplicated for this session. */ }
    if (!dialog.current?.open) setPopup(notice);
  }, [storageKey]);

  useEffect(() => {
    const request = new AbortController();
    const poll = () => { if (!document.hidden) void check(request.signal).catch(() => { /* Retries on the next poll. */ }); };
    poll();
    const timer = setInterval(poll, 15_000);
    document.addEventListener('visibilitychange', poll);
    return () => { request.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [check]);

  // Popups step aside on their own. The notification stays in the centre until it is cleared.
  useEffect(() => {
    if (!popup) return;
    const timer = setTimeout(() => setPopup(undefined), 4_000);
    return () => clearTimeout(timer);
  }, [popup]);

  async function update(action: 'READ' | 'CLEAR' | 'CLEAR_ALL', ids: string[] = []) {
    if (action !== 'CLEAR_ALL' && !ids.length) return;
    version.current++;
    setBusy(true);
    setError('');
    try {
      await api('/notifications', 'POST', action === 'CLEAR_ALL' ? { action } : { action, ids });
      version.current++;
      setRows(current => action === 'CLEAR_ALL' ? [] : action === 'CLEAR' ? current?.filter(row => !ids.includes(row.id)) : current?.map(row => ids.includes(row.id) ? { ...row, read: true } : row));
      if (action === 'CLEAR_ALL') setSelected([]);
      else if (action === 'CLEAR') setSelected(current => current.filter(id => !ids.includes(id)));
      if (action !== 'READ') setPopup(undefined);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Try again.'); }
    finally { setBusy(false); }
  }

  function open() {
    setPopup(undefined);
    setError('');
    dialog.current?.showModal();
    void check().catch(() => setError('Notifications couldn’t load. Try again.'));
  }

  const unread = rows?.filter(row => !row.read) ?? [];
  const all = rows?.map(row => row.id) ?? [];

  return <>
    <button type="button" className="icon-button notification-bell" onClick={open} aria-label={unread.length ? `Notifications, ${unread.length} unread` : 'Notifications'}>
      <Bell size={20} aria-hidden="true" />
      {unread.length > 0 && <span className="nav-badge" aria-hidden="true">{unread.length > 99 ? '99+' : unread.length}</span>}
    </button>

    <dialog ref={dialog} className="notification-centre" aria-labelledby="notification-title" onClose={() => setSelected([])}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="notification-panel">
        <div className="notice-heading">
          <h2 id="notification-title">Notifications</h2>
          <button type="button" className="icon-button" onClick={() => dialog.current?.close()} aria-label="Close notifications"><X size={18} aria-hidden="true" /></button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!rows && !error && <p role="status">Loading notifications…</p>}
        {rows?.length === 0 && <p className="muted">You’re all caught up.</p>}
        {rows && rows.length > 0 && <>
          <div className="notification-tools">
            <label><input type="checkbox" checked={selected.length === all.length} onChange={event => setSelected(event.target.checked ? all : [])} /> Select all</label>
            {unread.length > 0 && <button type="button" className="text-button" disabled={busy} onClick={() => void update('READ', unread.map(row => row.id))}>Mark all read</button>}
            {selected.length > 0 && <button type="button" className="text-button" disabled={busy} onClick={() => void update('CLEAR', selected)}>Clear selected ({selected.length})</button>}
            <button type="button" className="text-button" disabled={busy} onClick={() => void update('CLEAR_ALL')}>Clear all</button>
          </div>
          <ul className="notification-list">
            {rows.map(row => {
              const view = notificationView(row);
              return <li key={row.id} className={row.read ? undefined : 'unread'}>
                <input type="checkbox" aria-label={'Select ' + view.title} checked={selected.includes(row.id)}
                  onChange={event => setSelected(current => event.target.checked ? [...current, row.id] : current.filter(id => id !== row.id))} />
                <div>
                  <strong>{view.title}{!row.read && <span className="unread-label">New</span>}</strong>
                  <p>{view.description}</p>
                  <time className="muted" dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
                  <Link to={view.href} onClick={() => { dialog.current?.close(); if (!row.read) void update('READ', [row.id]); }}>{view.action}</Link>
                </div>
                <button type="button" className="icon-button" disabled={busy} aria-label={'Clear ' + view.title} title="Clear" onClick={() => void update('CLEAR', [row.id])}><X size={16} aria-hidden="true" /></button>
              </li>;
            })}
          </ul>
        </>}
      </div>
    </dialog>

    {createPortal(<aside className="request-notifications" aria-label="New notifications" aria-live="polite">
      {popup && <article className="comic-card request-notice form-stack">
        <div className="notice-heading"><Bell size={18} aria-hidden="true" /><h2>{popup.title}</h2>
          <button className="icon-button" type="button" aria-label="Dismiss popup" onClick={() => setPopup(undefined)}><X size={18} aria-hidden="true" /></button></div>
        <p>{popup.description}</p>
        {popup.href
          ? <Link className="button secondary compact-btn" to={popup.href} onClick={() => { setPopup(undefined); void update('READ', popup.ids); }}>{popup.action}</Link>
          : <button type="button" className="button secondary compact-btn" onClick={open}>{popup.action}</button>}
      </article>}
    </aside>, document.body)}
  </>;
}
