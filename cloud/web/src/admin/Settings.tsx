import { useState } from 'react';
import type { Config, Overview, Theme } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { toast } from './toast.tsx';

export function Settings({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const [c, setC] = useState<Config>(ov.config);
  const [busy, setBusy] = useState(false);
  const save = async (patch: Partial<Config>) => {
    setBusy(true);
    try { setC(await api<Config>('PUT', '/admin/config', patch)); await refresh(); toast('Saved', 'ok'); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  const sold = ov.state.totals.tickets > 0;
  return (
    <div className="settings">
      <section className="panel">
        <h3>TV theme</h3>
        <div className="themes">
          {(['classic', 'christmas'] as Theme[]).map((t) => (
            <button key={t} className={`theme-card theme-card-${t} ${c.theme === t ? 'on' : ''}`} disabled={busy} onClick={() => save({ theme: t })}>
              <span className="swatches"><i /><i /><i /><i /></span>
              <strong>{t === 'classic' ? 'Classic' : 'Christmas'}</strong>
              <span>{t === 'classic' ? 'Cream, red, cobalt, yellow' : 'Berry red, evergreen, gold and snow'}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="panel">
        <h3>Night</h3>
        <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save({ title: c.title, charityPct: c.charityPct, roundTo: c.roundTo, ...(sold ? {} : { stake: c.stake }) }); }}>
          <label className="field wide"><span>Title on the TV</span>
            <input value={c.title} maxLength={60} onChange={(e) => setC({ ...c, title: e.target.value })} /></label>
          <label className="field"><span>Ticket price (£)</span>
            <input type="number" min={0.5} step={0.5} disabled={sold} value={c.stake / 100}
              onChange={(e) => setC({ ...c, stake: Math.round(Number(e.target.value) * 100) })} />
            {sold && <small>Locked once tickets are sold</small>}</label>
          <label className="field"><span>Charity cut (%)</span>
            <input type="number" min={0} max={100} step={1} value={c.charityPct} onChange={(e) => setC({ ...c, charityPct: Number(e.target.value) })} />
            <small>Taken from each race's ticket money before payouts</small></label>
          <label className="field"><span>Round payouts down to</span>
            <select value={c.roundTo} onChange={(e) => setC({ ...c, roundTo: Number(e.target.value) })}>
              <option value={100}>Whole pounds (£1)</option><option value={50}>50p</option><option value={10}>10p</option><option value={500}>£5</option><option value={1}>Exact (1p)</option>
            </select>
            <small>Rounding leftovers roll into the next race</small></label>
          <div className="wide"><button className="btn btn-hot" disabled={busy}>Save settings</button></div>
        </form>
      </section>
      <section className="panel danger">
        <h3>Reset the night</h3>
        <p>Deletes every ticket and result so you can start again. Races, runners and videos stay.</p>
        <button className="btn btn-danger" onClick={async () => {
          const typed = prompt('Type RESET to delete all tickets and results');
          if (typed !== 'RESET') return;
          try { await api('POST', '/admin/reset', { confirm: 'RESET' }); await refresh(); toast('Night reset', 'ok'); }
          catch (e) { toast((e as Error).message); }
        }}>Reset tickets &amp; results</button>
      </section>
    </div>
  );
}
