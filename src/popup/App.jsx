import { useEffect, useMemo, useState } from 'react';
import {
  Check, ChevronRight, CircleAlert, ExternalLink, EyeOff, Home,
  ListFilter, LoaderCircle, PackageCheck, RefreshCw, Search, Settings,
  ShieldCheck, ShoppingBag, SlidersHorizontal, UserRoundCheck, UsersRound,
  WifiOff,
} from 'lucide-react';
import { extensionApi } from '../lib/extension.js';

const STATUS_LABELS = {
  ATTEMPTED: 'Attempt captured', CONFIRMED: 'Confirmed', ERROR: 'Error',
  PENDING_SYNC: 'Pending sync', REJECTED: 'Rejected', DUPLICATE: 'Recorded', DEMO: 'Demo',
};

function money(value) {
  const number = Number(value || 0);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(number);
}

function compactTime(value) {
  if (!value) return 'Just now';
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><span>S</span></span>;
}

function Header({ state, onSettings }) {
  const attention = state?.pendingCount > 0 || state?.connectionState === 'attention';
  const connected = state?.authenticated && !state?.sessionExpired && !attention;
  const connectionLabel = state?.previewMode ? 'Preview' : connected ? 'Connected' : attention ? 'Attention' : 'Paused';
  return (
    <header className="app-header">
      <div className="brand-lockup"><BrandMark /><div><strong>Sunaar</strong><small>BULLION</small></div></div>
      <div className="header-actions">
        <span className={`connection-pill ${state?.previewMode ? 'preview' : connected ? 'connected' : attention ? 'attention' : 'idle'}`}><i />{connectionLabel}</span>
        {state?.authenticated && <button className="icon-button" onClick={onSettings} aria-label="Open settings"><Settings size={17} /></button>}
      </div>
    </header>
  );
}

function SecurityNotice() {
  return <div className="security-notice"><ShieldCheck size={18} /><span>Sunaar never reads or stores your Arihant password, OTP or payment details.</span></div>;
}

function VendorSelectScreen({ expired, vendors, loading, onRefresh, onPair, busy, error, approvalCode }) {
  const [vendorId, setVendorId] = useState('');
  return (
    <main className="login-screen">
      <div className="login-art" aria-hidden="true"><span>Au</span><i>24K</i></div>
      <div className="eyebrow">GOLDYBIKE VENDOR NETWORK</div>
      <h1>Select your vendor</h1>
      <p className="lead">Choose your name once on this device. No Vendor ID or Sunaar password is required.</p>
      {expired && <div className="inline-alert error"><CircleAlert size={17} /><span>Your device session expired. Select the same vendor again; saved attempts remain on this device.</span></div>}
      <form onSubmit={(event) => { event.preventDefault(); onPair(vendorId); }}>
        <label>Vendor name
          <div className="select-with-icon"><UsersRound size={16} /><select value={vendorId} onChange={(event) => setVendorId(event.target.value)} disabled={loading || busy}>
            <option value="">{loading ? 'Loading active vendors…' : 'Choose vendor'}</option>
            {vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
          </select></div>
        </label>
        {error && <div className="form-error"><CircleAlert size={15} />{error}</div>}
        <button className="primary-button" type="submit" disabled={busy || loading || !vendorId}>
          {busy ? <LoaderCircle className="spin" size={18} /> : <UserRoundCheck size={18} />}
          {busy ? 'Pairing device…' : 'Continue with selected vendor'}
        </button>
      </form>
      {approvalCode && <div className="approval-card"><ShieldCheck size={18} /><div><strong>Admin approval required</strong><span>Send this device code to Goldybike admin:</span><code>{approvalCode}</code></div></div>}
      <button className="text-button" type="button" onClick={onRefresh} disabled={loading || busy}><RefreshCw className={loading ? 'spin' : ''} size={14} />Refresh vendor list</button>
      <SecurityNotice />
    </main>
  );
}

function SecureStorageErrorScreen({ message }) {
  return <main className="login-screen storage-error-screen">
    <div className="login-art" aria-hidden="true"><span>!</span></div>
    <div className="eyebrow">SECURE STORAGE BLOCKED</div>
    <h1>Device pairing needs admin help</h1>
    <p className="lead">{message}</p>
    <div className="inline-alert error"><CircleAlert size={17} /><span>Sunaar will not replace or erase the saved pairing automatically. Contact Goldybike admin.</span></div>
    <SecurityNotice />
  </main>;
}

function StatusBadge({ status }) {
  return <span className={`status-badge ${String(status || '').toLowerCase()}`}>{STATUS_LABELS[status] || status}</span>;
}

function AttemptCard({ order, compact = false }) {
  return (
    <article className={`order-card ${compact ? 'compact' : ''}`}>
      <div className="order-icon"><PackageCheck size={19} /></div>
      <div className="order-main">
        <div className="order-title"><strong>{order.symbol || 'Bullion BUY attempt'}</strong><StatusBadge status={order.status} /></div>
        <div className="order-meta"><span>{order.quantity || '—'} × {money(order.price)}</span><span>{compactTime(order.capturedAt)}</span></div>
        <div className="order-total">{money(order.total || Number(order.quantity || 0) * Number(order.price || 0))}</div>
        {order.detail && <div className="order-id">{order.detail}</div>}
        {!compact && order.orderId && <div className="order-id">Order {order.orderId}</div>}
      </div>
    </article>
  );
}

function HomeView({ state, onRefresh }) {
  const attempts = state.recentOrders || [];
  const today = new Date().toDateString();
  const todayAttempts = attempts.filter((entry) => new Date(entry.capturedAt).toDateString() === today);
  const confirmed = todayAttempts.filter((entry) => entry.outcome === 'CONFIRMED').length;
  const vendorName = state.vendor?.name || 'Vendor';
  const verification = state.verificationState;
  return (
    <main className="screen-content home-view">
      <div className="greeting"><div><span>Selected vendor</span><h1>{vendorName}</h1></div><span className="vendor-pill">{state.vendor?.code || 'ACTIVE'}</span></div>
      {state.previewMode && <div className="inline-alert preview-alert"><CircleAlert size={17} /><span><strong>Preview only.</strong> Sample attempts are local; the collector is not contacted.</span></div>}
      <section className={`tracking-card ${state.trackingEnabled ? 'active' : 'paused'}`}>
        <div className="tracking-icon">{state.trackingEnabled ? <Check size={22} /> : <EyeOff size={22} />}</div>
        <div><h2>{state.trackingEnabled ? 'Tracking is active' : 'Tracking is paused'}</h2><p>{state.trackingEnabled ? 'Every Arihant BUY click, error and confirmation in this browser is recorded.' : 'BUY attempts are not recorded until tracking is turned on.'}</p></div>
      </section>
      {verification?.status === 'WAITING_CONFIRMATION' && <div className="inline-alert warning verification-alert"><LoaderCircle className="spin" size={17} /><span><strong>BUY attempt captured.</strong> Waiting for Arihant result.</span></div>}
      {verification?.status === 'CONFIRMED' && <div className="inline-alert success verification-alert"><Check size={17} /><span><strong>Arihant confirmed the BUY.</strong> The confirmed lifecycle row is syncing securely.</span></div>}
      {verification?.status === 'ERROR' && <div className="inline-alert error verification-alert"><CircleAlert size={17} /><span><strong>Arihant returned an error.</strong> {verification.errorMessage}</span></div>}
      <button className="primary-button open-button" onClick={() => extensionApi.openArihant()}><ShoppingBag size={18} />Open Arihant<ExternalLink size={15} /></button>
      <section className="metrics-row">
        <div className="metric-card"><span>Attempts today</span><strong>{todayAttempts.length}</strong><small>Captured on this device</small></div>
        <div className="metric-card"><span>Confirmed today</span><strong>{confirmed}</strong><small>Arihant-confirmed BUYs</small></div>
      </section>
      {state.pendingCount > 0 && <div className="inline-alert warning"><WifiOff size={17} /><span><strong>{state.pendingCount} lifecycle event{state.pendingCount === 1 ? '' : 's'} saved locally.</strong> Sunaar will retry automatically.</span><button onClick={onRefresh}><RefreshCw size={15} /></button></div>}
      <div className="section-heading"><div><span>Latest activity</span><small>{attempts.length ? 'From this paired device' : 'Waiting for the first BUY attempt'}</small></div><button onClick={onRefresh} aria-label="Refresh attempts"><RefreshCw size={15} /></button></div>
      {attempts[0] ? <AttemptCard order={attempts[0]} /> : <div className="empty-state"><ShoppingBag size={23} /><strong>No BUY attempts yet</strong><span>Open Arihant and press an approved BUY button.</span></div>}
    </main>
  );
}

function AttemptsView({ state }) {
  const [filter, setFilter] = useState('ALL');
  const [query, setQuery] = useState('');
  const attempts = (state.recentOrders || []).filter((entry) =>
    (filter === 'ALL' || entry.status === filter || entry.outcome === filter) &&
    (!query || `${entry.orderId || ''} ${entry.symbol || ''}`.toLowerCase().includes(query.toLowerCase())));
  return (
    <main className="screen-content orders-view">
      <div className="page-title"><div><span>VENDOR ATTEMPTS</span><h1>Recent activity</h1></div><ListFilter size={20} /></div>
      <div className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search product or order ID" /></div>
      <div className="filter-row">{['ALL', 'ATTEMPTED', 'CONFIRMED', 'ERROR', 'PENDING_SYNC'].map((value) => <button key={value} className={filter === value ? 'selected' : ''} onClick={() => setFilter(value)}>{value === 'ALL' ? 'All' : STATUS_LABELS[value]}</button>)}</div>
      <div className="order-list">{attempts.length ? attempts.map((entry) => <AttemptCard key={entry.attemptId || entry.eventId} order={entry} compact />) : <div className="empty-state"><Search size={22} /><strong>No matching activity</strong><span>Try another status or product.</span></div>}</div>
    </main>
  );
}

function SettingsView({ state, onToggle, onUnpair, busy }) {
  return (
    <main className="screen-content settings-view">
      <div className="page-title"><div><span>SECURE DEVICE</span><h1>Settings</h1></div><SlidersHorizontal size={20} /></div>
      <section className="profile-card"><BrandMark /><div><strong>{state.vendor?.name}</strong><span>{state.vendor?.code || 'Active vendor'} • Paired to this browser</span></div><ShieldCheck size={19} /></section>
      <section className="settings-list">
        <div className="setting-row"><div><strong>Attempt tracking</strong><span>Capture Arihant BUY clicks, errors and confirmations</span></div><button role="switch" aria-checked={state.trackingEnabled} className={`toggle ${state.trackingEnabled ? 'on' : ''}`} onClick={() => onToggle(!state.trackingEnabled)}><i /></button></div>
        <button className="setting-link" onClick={() => extensionApi.openTrades()}><div><strong>Open Arihant trades</strong><span>Review the source ledger</span></div><ChevronRight size={18} /></button>
        <button className="setting-link" onClick={() => extensionApi.openOptions()}><div><strong>Admin connection setup</strong><span>Collector and privacy settings</span></div><ChevronRight size={18} /></button>
      </section>
      <SecurityNotice />
      <button className="danger-button" onClick={onUnpair} disabled={busy}><UsersRound size={17} />Change selected vendor</button>
      <div className="version-note">Sunaar – Bullion v0.3.0<br />Goldybike vendor network</div>
    </main>
  );
}

function BottomNav({ active, onChange }) {
  return <nav className="bottom-nav">{[['home', Home, 'Home'], ['attempts', ShoppingBag, 'Attempts'], ['settings', Settings, 'Settings']].map(([key, Icon, label]) => <button key={key} className={active === key ? 'active' : ''} onClick={() => onChange(key)}><Icon size={19} /><span>{label}</span></button>)}</nav>;
}

export default function App() {
  const [state, setState] = useState(null);
  const [vendors, setVendors] = useState([]);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [approvalCode, setApprovalCode] = useState('');
  const [active, setActive] = useState('home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async () => { try { setState(await extensionApi.getState()); } catch (err) { setError(err.message); } };
  const loadVendors = async () => {
    setDirectoryBusy(true); setError('');
    try { setVendors((await extensionApi.listVendors()).vendors || []); }
    catch (err) { setVendors([]); setError(err.message); }
    finally { setDirectoryBusy(false); }
  };

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 15_000);
    return () => clearInterval(interval);
  }, []);
  useEffect(() => { if (state && !state.authenticated && !state.secureStorageError) loadVendors(); }, [state?.authenticated, state?.secureStorageError]);

  const handlers = useMemo(() => ({
    pair: async (vendorId) => {
      setBusy(true); setError(''); setApprovalCode('');
      try { setState(await extensionApi.pairVendor(vendorId)); }
      catch (err) { setError(err.message); setApprovalCode(err.approvalCode || ''); }
      finally { setBusy(false); }
    },
    toggle: async (enabled) => { setBusy(true); try { setState(await extensionApi.setTracking(enabled)); } finally { setBusy(false); } },
    unpair: async () => {
      setBusy(true); setError('');
      try { setState(await extensionApi.unpairVendor()); setActive('home'); }
      catch (err) { setError(err.message); }
      finally { setBusy(false); }
    },
  }), []);

  if (!state) return <div className="loading-screen"><BrandMark /><LoaderCircle className="spin" size={20} /><span>Securing your device…</span></div>;
  return (
    <div className="app-shell">
      <Header state={state} onSettings={() => setActive('settings')} />
      {state.secureStorageError ? <SecureStorageErrorScreen message={state.secureStorageError} /> : !state.authenticated ? <VendorSelectScreen expired={state.sessionExpired} vendors={vendors} loading={directoryBusy} onRefresh={loadVendors} onPair={handlers.pair} busy={busy} error={error} approvalCode={approvalCode} /> : <>
        {active === 'home' && <HomeView state={state} onRefresh={async () => { setBusy(true); try { setState(await extensionApi.syncNow()); } finally { setBusy(false); } }} />}
        {active === 'attempts' && <AttemptsView state={state} />}
        {active === 'settings' && <SettingsView state={state} onToggle={handlers.toggle} onUnpair={handlers.unpair} busy={busy} />}
        <BottomNav active={active} onChange={setActive} />
      </>}
    </div>
  );
}
