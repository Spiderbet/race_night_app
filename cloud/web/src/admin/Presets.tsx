import { useEffect, useState } from 'react';
import type { PresetInfo } from '../../../shared/presets.ts';
import { LIBRARY_PREFIX } from '../../../shared/presets.ts';
import type { AdminRace, Overview } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { toast } from './toast.tsx';

/** Length of a remote video in seconds, read from its metadata only. */
function remoteDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    const done = (d: number) => { v.removeAttribute('src'); v.load(); resolve(d); };
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 20000);
    v.src = url;
  });
}

/** The 12 pre-made races: load one (or all) with runners, result and library video. */
export function Presets({ ov, refresh, onLoaded }: { ov: Overview; refresh: () => Promise<void>; onLoaded: (id: string) => void }) {
  const [list, setList] = useState<PresetInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = async () => {
    try { setList(await api<PresetInfo[]>('GET', '/admin/presets')); } catch (e) { toast((e as Error).message); }
  };
  useEffect(() => { reload(); }, [ov.races.length]);

  const raceFor = (p: PresetInfo) => ov.races.find((r) => r.name === p.name);

  const load = async (p: PresetInfo): Promise<AdminRace | null> => {
    const durationSec = p.videoUrl ? await remoteDuration(p.videoUrl) : 0;
    return api<AdminRace>('POST', `/admin/presets/${p.key}`, { durationSec });
  };
  const attach = async (p: PresetInfo, race: AdminRace) => {
    const durationSec = p.videoUrl ? await remoteDuration(p.videoUrl) : 0;
    await api('PUT', `/admin/races/${race.id}/video`, { objectPath: LIBRARY_PREFIX + p.fileName, fileName: p.fileName, durationSec });
  };

  const one = async (p: PresetInfo) => {
    setBusy(p.key);
    try {
      const r = await load(p);
      await refresh();
      toast(`Loaded ${p.name}`, 'ok');
      if (r) onLoaded(r.id);
    } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const attachOne = async (p: PresetInfo, race: AdminRace) => {
    setBusy(p.key);
    try { await attach(p, race); await refresh(); await reload(); toast('Video attached', 'ok'); }
    catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const all = async () => {
    if (!list) return;
    setBusy('all');
    let n = 0;
    try {
      for (const p of list) {
        if (raceFor(p)) continue;
        await load(p);
        n++;
      }
      toast(n ? `Loaded ${n} race${n === 1 ? '' : 's'}` : 'All pre-made races are already loaded', 'ok');
    } catch (e) { toast((e as Error).message); } finally { await refresh(); setBusy(null); }
  };

  const ready = list?.filter((p) => p.videoReady).length ?? 0;
  return (
    <section className="panel presets">
      <div className="presets-head">
        <div>
          <h2>Pre-made races</h2>
          <p className="help">Each one comes with its runners, finishing order (1st–4th) and commentary video. {list && <>Videos found: <strong>{ready} of {list.length}</strong>.</>}</p>
        </div>
        <button className="btn btn-hot" disabled={!list || busy !== null || list.every((p) => raceFor(p))} onClick={all}>
          {busy === 'all' ? 'Loading…' : 'Load all in order'}
        </button>
      </div>
      {!list ? <p className="empty small">Loading…</p> : (
        <ul className="preset-list">
          {list.map((p) => {
            const race = raceFor(p);
            return (
              <li key={p.key} className={race ? 'loaded' : ''}>
                <span className="preset-num mono">{p.key}</span>
                <span className="preset-body">
                  <strong>{p.name}</strong>
                  <span className="checks">
                    <span className={`chip theme-${p.theme.toLowerCase()}`}>{p.theme}</span>
                    <span className={p.videoReady ? 'ok' : 'todo'} title={p.fileName}>{p.videoReady ? '✓ Video' : '○ Video not uploaded'}</span>
                  </span>
                </span>
                {!race
                  ? <button className="btn btn-sm" disabled={busy !== null} onClick={() => one(p)}>{busy === p.key ? 'Loading…' : 'Load'}</button>
                  : !race.video && p.videoReady && race.status === 'pending'
                    ? <button className="btn btn-sm" disabled={busy !== null} onClick={() => attachOne(p, race)}>Attach video</button>
                    : <span className="chip">Race {race.order}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="help">Videos go in the <code>library/</code> folder of the video bucket with the exact file names shown above (hover a row to see it).</p>
    </section>
  );
}
