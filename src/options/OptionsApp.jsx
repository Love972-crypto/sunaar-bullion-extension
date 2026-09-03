import { useEffect, useState } from 'react';
import { Check, CircleAlert, Database, LoaderCircle, LockKeyhole, Save, ShieldCheck, TestTube2 } from 'lucide-react';
import { extensionApi, isPreviewMode } from '../lib/extension.js';
import { COLLECTOR_ORIGIN } from '../core/collector-config.js';

export default function OptionsApp() {
  const previewMode = isPreviewMode();
  const [config, setConfig] = useState({ authEndpoint: '', eventEndpoint: '' });
  const [status, setStatus] = useState({ type: '', message: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => { extensionApi.getConfig().then((result) => setConfig(result.config)).catch((error) => setStatus({ type: 'error', message: error.message })); }, []);

  const save = async () => {
    setBusy(true); setStatus({ type: '', message: '' });
    try {
      const result = await extensionApi.saveConfig(config);
      setStatus(result?.previewOnly
        ? { type: 'preview', message: 'PREVIEW_ONLY — settings were not saved to an installed extension.' }
        : { type: 'success', message: 'Secure collector settings saved.' });
    }
    catch (error) { setStatus({ type: 'error', message: error.message }); }
    finally { setBusy(false); }
  };

  const test = async () => {
    setBusy(true); setStatus({ type: '', message: '' });
    try {
      const result = await extensionApi.testConnection();
      setStatus(result?.previewOnly || result?.state?.previewMode
        ? { type: 'preview', message: 'PREVIEW_ONLY — no collector or Google Sheet connection was tested.' }
        : { type: 'success', message: 'Connection is ready and pending events were checked.' });
    }
    catch (error) { setStatus({ type: 'error', message: error.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="options-shell">
      <header><div className="options-mark">S</div><div><span>Sunaar</span><small>BULLION • ADMIN SETUP</small></div></header>
      <main>
        <section className="intro"><div><span>{previewMode ? 'PREVIEW_ONLY' : 'SECURE COLLECTOR'}</span><h1>Extension connection setup</h1><p>{previewMode ? 'Preview only—changes and connection checks do not reach the installed extension, n8n or Google Sheets.' : 'These settings are controlled by Goldybike administration. Vendors never need Arihant credentials here.'}</p></div><ShieldCheck size={40} /></section>
        <section className="options-card">
          <div className="card-heading"><Database size={19} /><div><h2>n8n collector endpoints</h2><p>Only the approved {new URL(COLLECTOR_ORIGIN).hostname} host is accepted.</p></div></div>
          <label>Vendor directory and pairing webhook<input value={config.authEndpoint} onChange={(event) => setConfig({ ...config, authEndpoint: event.target.value })} spellCheck="false" /></label>
          <label>Vendor attempt event webhook<input value={config.eventEndpoint} onChange={(event) => setConfig({ ...config, eventEndpoint: event.target.value })} spellCheck="false" /></label>
          {status.message && <div className={`options-alert ${status.type}`}>{status.type === 'success' ? <Check size={17} /> : <CircleAlert size={17} />}<span>{status.message}</span></div>}
          <div className="button-row"><button className="secondary" onClick={test} disabled={busy}><TestTube2 size={17} />{previewMode ? 'Preview check' : 'Test connection'}</button><button className="primary" onClick={save} disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}{previewMode ? 'Preview save' : 'Save settings'}</button></div>
        </section>
        <section className="privacy-card"><LockKeyhole size={20} /><div><h2>Privacy boundary</h2><ul><li>Runs only on Arihant Buy, Trades and Pending Orders pages.</li><li>Never reads Login fields, browser cookies, localStorage or request URLs.</li><li>Sends only paired vendor identity and bounded BUY-attempt details.</li><li>Failed events stay inside the approved browser profile and retry automatically.</li></ul></div></section>
      </main>
      <footer>Sunaar – Bullion v0.3.0 • Goldybike vendor network</footer>
    </div>
  );
}
