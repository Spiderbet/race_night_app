import { useEffect, useRef, useState } from 'react';
import type { AdminRace, Overview } from '../../../shared/types.ts';
import { RUNNERS_PER_RACE } from '../../../shared/types.ts';
import { api, token } from '../shared/api.ts';
import { festiveNames } from '../shared/phases.ts';
import { SaddleCloth } from '../shared/SaddleCloth.tsx';
import { Presets } from './Presets.tsx';
import { toast } from './toast.tsx';

const PLACE = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
const blankRunners = () => Array.from({ length: RUNNERS_PER_RACE }, (_, i) => ({ number: i + 1, name: '' }));

export function Races({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const [selected, setSelected] = useState<string | null>(ov.races[0]?.id ?? 'presets');
  const race = ov.races.find((r) => r.id === selected) ?? null;

  const add = async () => {
    try {
      const names = festiveNames(RUNNERS_PER_RACE);
      const r = await api<AdminRace>('POST', '/admin/races', {
        name: `Race ${ov.races.length + 1}`,
        runners: names.map((name, i) => ({ number: i + 1, name })),
      });
      await refresh();
      setSelected(r.id);
    } catch (e) { toast((e as Error).message); }
  };
  const move = async (id: string, dir: -1 | 1) => {
    const ids = ov.races.map((r) => r.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await api('POST', '/admin/races/reorder', { ids }); await refresh(); } catch (e) { toast((e as Error).message); }
  };

  return (
    <div className="races">
      <aside className="race-list">
        {ov.races.map((r) => (
          <div key={r.id} className={`race-item ${r.id === selected ? 'on' : ''} ${r.status}`} onClick={() => setSelected(r.id)}>
            <span className="race-item-num">{r.order}</span>
            <span className="race-item-body">
              <strong>{r.name}</strong>
              <span className="checks">
                <span className={r.video ? 'ok' : 'todo'}>{r.video ? '✓ Video' : '○ Video'}</span>
                <span className={r.result.length ? 'ok' : 'todo'}>{r.result.length ? '✓ Result' : '○ Result'}</span>
                {r.status !== 'pending' && <span className="chip">{r.status === 'done' ? 'Run' : 'Live'}</span>}
              </span>
            </span>
            <span className="race-item-move" onClick={(e) => e.stopPropagation()}>
              <button className="icon" aria-label="Move up" onClick={() => move(r.id, -1)}>▲</button>
              <button className="icon" aria-label="Move down" onClick={() => move(r.id, 1)}>▼</button>
            </span>
          </div>
        ))}
        <button className="btn btn-hot add-race" onClick={add}>+ Add race</button>
        <button className={`btn add-race ${selected === 'presets' ? 'on' : ''}`} onClick={() => setSelected('presets')}>★ Pre-made races</button>
      </aside>
      {selected === 'presets' ? <Presets ov={ov} refresh={refresh} onLoaded={() => undefined} />
        : race ? <RaceEditor key={race.id} race={race} refresh={refresh} onDeleted={() => setSelected(null)} />
        : <section className="panel empty">Add your first race. You can name the runners, upload the race video and set the result.</section>}
    </div>
  );
}

function RaceEditor({ race, refresh, onDeleted }: { race: AdminRace; refresh: () => Promise<void>; onDeleted: () => void }) {
  const [name, setName] = useState(race.name);
  const [runners, setRunners] = useState(race.runners.length ? race.runners : blankRunners());
  const [result, setResult] = useState<number[]>(race.result);
  const [busy, setBusy] = useState(false);
  const locked = race.status === 'done';
  const dirty = name !== race.name || JSON.stringify(runners) !== JSON.stringify(race.runners) || JSON.stringify(result) !== JSON.stringify(race.result);

  const save = async () => {
    setBusy(true);
    try {
      await api('PUT', `/admin/races/${race.id}`, { name, runners, ...(locked ? {} : { result }) });
      await refresh();
      toast('Race saved', 'ok');
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!confirm(`Delete "${race.name}"? This can't be undone.`)) return;
    try { await api('DELETE', `/admin/races/${race.id}`); onDeleted(); await refresh(); } catch (e) { toast((e as Error).message); }
  };

  return (
    <section className="panel editor">
      <div className="editor-head">
        <span className="editor-num">{race.order}</span>
        <label className="field grow"><span>Race name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      </div>

      <div className="editor-cols">
        <div>
          <h3>Runners <button className="link" onClick={() => {
            const names = festiveNames(RUNNERS_PER_RACE);
            setRunners(runners.map((r, i) => ({ ...r, name: names[i] })));
          }}>Festive names ✦</button></h3>
          <div className="runner-inputs">
            {runners.map((r, i) => (
              <label key={r.number} className="runner-input">
                <SaddleCloth n={r.number} size={44} />
                <input value={r.name} maxLength={40} placeholder={`Runner ${r.number}`}
                  onChange={(e) => setRunners(runners.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              </label>
            ))}
          </div>
        </div>
        <div>
          <h3>Finishing order <span className="hint">hidden from the TV until the race is run</span></h3>
          <p className="help">Tap the runners in the order they finish in the video. Enter every place: on the last race an unbacked winner passes the pool down the order.</p>
          <div className="order-pick">
            {runners.map((r) => {
              const pos = result.indexOf(r.number);
              return (
                <button key={r.number} disabled={locked} className={`order-btn ${pos >= 0 ? 'picked' : ''}`}
                  onClick={() => setResult(pos >= 0 ? result.slice(0, pos) : [...result, r.number])}
                  title={pos >= 0 ? 'Remove this and later places' : 'Add next place'}>
                  <SaddleCloth n={r.number} size={48} />
                  <span className="order-pos">{pos >= 0 ? PLACE[pos] : ''}</span>
                </button>
              );
            })}
          </div>
          <ol className="order-list">
            {result.map((n, i) => (
              <li key={n}><span className="mono">{PLACE[i]}</span><SaddleCloth n={n} size={24} />{runners[n - 1]?.name || `Runner ${n}`}</li>
            ))}
          </ol>
          {!locked && result.length > 0 && <button className="link" onClick={() => setResult([])}>Clear order</button>}
          {locked && <p className="help">This race has been run, so the result is locked. Use "Undo step" on the Live tab to change it.</p>}
        </div>
      </div>

      <VideoBox race={race} refresh={refresh} />

      <div className="editor-foot">
        <button className="btn btn-hot btn-lg" disabled={!dirty || busy} onClick={save}>{busy ? 'Saving…' : dirty ? 'Save race' : 'Saved'}</button>
        {race.status === 'pending' && race.tickets === 0 && <button className="btn btn-danger-ghost" onClick={del}>Delete race</button>}
      </div>
    </section>
  );
}

function readDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => { resolve(Number.isFinite(v.duration) ? v.duration : 0); URL.revokeObjectURL(v.src); };
    v.onerror = () => resolve(0);
    v.src = URL.createObjectURL(file);
  });
}

function VideoBox({ race, refresh }: { race: AdminRace; refresh: () => Promise<void> }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const xhr = useRef<XMLHttpRequest | null>(null);
  useEffect(() => () => xhr.current?.abort(), []);

  const upload = async (file: File) => {
    if (!file.type.startsWith('video/')) { toast('Please choose a video file (MP4).'); return; }
    setProgress(0);
    try {
      const durationSec = await readDuration(file);
      const target = await api<{ uploadUrl: string; method: string; headers: Record<string, string>; objectPath: string }>(
        'POST', `/admin/races/${race.id}/video/upload-url`, { fileName: file.name, contentType: file.type, size: file.size });
      await new Promise<void>((resolve, reject) => {
        const x = new XMLHttpRequest();
        xhr.current = x;
        x.open(target.method, target.uploadUrl);
        for (const [k, v] of Object.entries(target.headers)) {
          x.setRequestHeader(k, k.toLowerCase() === 'authorization' ? `Bearer ${token.get()}` : v);
        }
        x.upload.onprogress = (e) => e.lengthComputable && setProgress(e.loaded / e.total);
        x.onload = () => (x.status < 300 ? resolve() : reject(new Error(`Upload failed (${x.status})`)));
        x.onerror = () => reject(new Error('Upload failed. Check your connection.'));
        x.send(file);
      });
      await api('PUT', `/admin/races/${race.id}/video`, { objectPath: target.objectPath, fileName: file.name, durationSec });
      await refresh();
      toast('Video uploaded', 'ok');
    } catch (e) { toast((e as Error).message); } finally { setProgress(null); }
  };

  return (
    <div className="video-box">
      <h3>Race video</h3>
      {race.video && progress === null ? (
        <div className="video-have">
          <video src={race.video.url} controls preload="metadata" />
          <div className="video-meta">
            <strong>{race.video.fileName}</strong>
            <span className="mono">{race.video.durationSec ? `${Math.floor(race.video.durationSec / 60)}:${String(Math.round(race.video.durationSec % 60)).padStart(2, '0')}` : ''}</span>
            <div className="row">
              <button className="btn btn-ghost" onClick={() => input.current?.click()}>Replace</button>
              <button className="btn btn-danger-ghost" onClick={async () => {
                if (!confirm('Remove this video?')) return;
                try { await api('DELETE', `/admin/races/${race.id}/video`); await refresh(); } catch (e) { toast((e as Error).message); }
              }}>Remove</button>
            </div>
          </div>
        </div>
      ) : (
        <div className={`drop ${drag ? 'drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) upload(f); }}
          onClick={() => progress === null && input.current?.click()}>
          {progress === null ? <><strong>Drop an MP4 here</strong><span>or tap to choose a file</span></> : (
            <div className="progress"><div className="bar" style={{ width: `${Math.round(progress * 100)}%` }} /><span className="mono">{Math.round(progress * 100)}%</span></div>
          )}
        </div>
      )}
      <input ref={input} type="file" accept="video/mp4,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
    </div>
  );
}
