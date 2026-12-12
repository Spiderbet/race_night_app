import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import type { DisplayRace, DisplayState } from '../../../shared/types.ts';
import { Logo } from '../shared/Logo.tsx';
import { money } from '../shared/money.ts';
import { SaddleCloth } from '../shared/SaddleCloth.tsx';
import { useLiveState } from '../shared/live.ts';
import { Snow } from './Snow.tsx';

const W = 1920;
const H = 1080;

function useStageScale() {
  const [s, setS] = useState(1);
  useLayoutEffect(() => {
    const fit = () => setS(Math.min(window.innerWidth / W, window.innerHeight / H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return s;
}

const params = new URLSearchParams(location.search);

export function Display() {
  const { state, online, offset } = useLiveState();
  const scale = useStageScale();
  const [started, setStarted] = useState(params.has('autostart'));
  const theme = state?.night.theme ?? 'classic';

  useEffect(() => {
    document.title = state ? `${state.night.title} · TV` : 'Race Night · TV';
  }, [state?.night.title]);

  const start = () => {
    setStarted(true);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className={`tv theme-${theme} ${started ? 'tv-live' : ''}`} onClick={started ? undefined : start}
      onKeyDown={started ? undefined : start} tabIndex={0}>
      <div className="stage" style={{ '--s': scale } as CSSProperties}>
        {theme === 'christmas' && <Snow />}
        {state ? <Screen state={state} offset={offset} /> : <div className="loading"><Logo className="logo-xl" /></div>}
        {!started && (
          <div className="splash">
            <Logo className="splash-logo" hat={theme === 'christmas'} />
            <p>Click or press OK to start the display</p>
          </div>
        )}
        {state && <HostVoice state={state} started={started} offset={offset} />}
        {!online && <div className="offline" title="Reconnecting" />}
      </div>
    </div>
  );
}

/** Virtual Host: plays each new announcement cue once, in order. A clip with an avatar video shows the
 *  host on screen (the video carries the sound); he slides in, speaks, and slides away when done.
 *  Clips without a video are voice only. Stops when the race video starts. */
function HostVoice({ state, started, offset }: { state: DisplayState; started: boolean; offset: MutableRefObject<number> }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const lastId = useRef<number | null>(null);
  const run = useRef(0); // bumps on every stop so stale callbacks do nothing
  const [speaking, setSpeaking] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [cutout, setCutout] = useState(false); // transparent (WebM) video: the host stands on the screen itself
  const cue = state.host?.enabled ? state.host.cue : null;
  const racing = state.phase === 'racing';

  const stop = () => {
    run.current++;
    const a = audio.current;
    if (a) { a.onended = null; a.onerror = null; a.pause(); a.removeAttribute('src'); a.load(); }
    const v = video.current;
    if (v) { v.onended = null; v.onerror = null; v.pause(); }
    setSpeaking(false);
    setOnScreen(false);
  };

  useEffect(() => {
    if (!cue || cue.id === lastId.current) return;
    lastId.current = cue.id;
    stop();
    // Only play fresh cues: reloading the TV page must not repeat an old announcement.
    const age = Date.now() + offset.current - cue.at;
    if (!started || !cue.urls.length || age > 30_000) return;
    audio.current ??= new Audio();
    const a = audio.current;
    const me = run.current;
    let i = 0;
    const next = () => {
      if (me !== run.current) return;
      if (i >= cue.urls.length) { setSpeaking(false); setOnScreen(false); return; }
      const src = cue.urls[i];
      const vid = cue.videos?.[i] ?? null;
      i++;
      const v = video.current;
      if (vid && v) {
        const fallback = () => { // the video would not play: say it with the voice instead
          if (me !== run.current) return;
          v.onended = null; v.onerror = null;
          playAudio(src);
        };
        v.onended = next;
        v.onerror = fallback;
        v.src = vid;
        v.currentTime = 0;
        setCutout(/\.webm$/i.test(new URL(vid, location.href).pathname));
        setSpeaking(false);
        setOnScreen(true);
        v.play().catch(fallback);
      } else {
        setOnScreen(false);
        playAudio(src);
      }
    };
    const playAudio = (src: string) => {
      a.onended = next;
      a.onerror = next;
      a.src = src;
      a.play().then(() => { if (me === run.current) setSpeaking(true); }).catch(next);
    };
    next();
  }, [cue?.id, started]);

  useEffect(() => { if (racing) stop(); }, [racing]);
  useEffect(() => { if (!state.host?.enabled) stop(); }, [state.host?.enabled]);
  useEffect(() => () => stop(), []);

  return (
    <>
      <div className={`host-avatar ${cutout ? 'cutout' : ''} ${onScreen ? 'in' : ''}`} aria-hidden>
        <video ref={video} playsInline preload="auto" />
        <div className="host-avatar-tag">Your host</div>
      </div>
      {speaking && !onScreen && <div className="host-speaking" aria-hidden><i /><i /><i /><i /></div>}
    </>
  );
}

function Screen({ state, offset }: { state: DisplayState; offset: MutableRefObject<number> }) {
  const { phase, race } = state;
  return (
    <>
      {race?.video && (phase === 'closed' || phase === 'racing') && (
        <RaceVideo key={race.id} race={race} playing={phase === 'racing'} offset={offset} />
      )}
      {phase === 'welcome' && <Welcome state={state} />}
      {phase === 'finale' && <Finale state={state} />}
      {race && (phase === 'betting' || phase === 'closed') && <Board state={state} race={race} reveal={phase === 'closed'} />}
      {race && phase === 'racing' && <RacingOverlay state={state} race={race} />}
      {race && phase === 'result' && <Result state={state} race={race} />}
      {phase !== 'racing' && <Ticker state={state} />}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
function Welcome({ state }: { state: DisplayState }) {
  const xmas = state.night.theme === 'christmas';
  return (
    <div className="welcome">
      <div className="welcome-left">
        <Logo className="logo-xl" hat={xmas} />
        {state.night.title.trim().toLowerCase() !== 'race night' && <h1 className="welcome-title">{state.night.title}</h1>}
        <div className="welcome-tag">{xmas ? 'Christmas night at the races' : 'Tonight at the races'}</div>
      </div>
      <div className="card-list">
        <div className="card-head">Tonight's card</div>
        {state.races.length === 0 && <div className="card-row muted">Races coming soon</div>}
        {state.races.slice(0, 8).map((r) => (
          <div className="card-row" key={r.id}>
            <span className="card-num">{r.order}</span>
            <span className="card-name">{r.name}</span>
          </div>
        ))}
        {state.races.length > 8 && <div className="card-row muted">+ {state.races.length - 8} more</div>}
      </div>
    </div>
  );
}

function RaceBadge({ race, total }: { race: DisplayRace; total: number }) {
  return (
    <div className="race-badge">
      <span className="race-badge-label">Race</span>
      <span className="race-badge-num">{race.order}</span>
      <span className="race-badge-of">of {total}</span>
    </div>
  );
}

function PoolBlock({ race }: { race: DisplayRace }) {
  const pool = useCountUp(race.net, 700);
  return (
    <div className="pool">
      <span className="pool-label">Pool</span>
      <span className="pool-value mono">{money(pool)}</span>
      {race.carryIn > 0 && <span className="pool-roll">incl. {money(race.carryIn)} rollover</span>}
    </div>
  );
}

function Board({ state, race, reveal }: { state: DisplayState; race: DisplayRace; reveal: boolean }) {
  const anyUnbacked = race.runners.some((r) => r.pays === null);
  const final = state.races.filter((r) => r.status === 'pending').length === 0;
  return (
    <div className={`board ${reveal ? 'is-reveal' : 'is-betting'}`}>
      <header className="board-head">
        <RaceBadge race={race} total={state.totalRaces} />
        <div className="board-title">
          <div className={`status-tag ${reveal ? 'tag-closed' : 'tag-open'}`}>
            {reveal ? 'Betting closed' : <><i className="pulse" />Betting open</>}
          </div>
          <h1>{race.name}</h1>
        </div>
        <PoolBlock race={race} />
      </header>
      {reveal && (
        <div className="reveal-row">
          <div className="reveal-banner">If it wins, every {money(state.night.stake)} ticket pays</div>
          {anyUnbacked && (
            <div className="board-foot">
              {final
                ? 'Final race: if an unbacked runner wins, the pool goes to the next placed runner with tickets'
                : 'If an unbacked runner wins, the whole pool rolls into the next race'}
            </div>
          )}
        </div>
      )}
      <div className="runners">
        {race.runners.map((r, i) => (
          <div className="runner" key={r.number} style={{ '--i': i } as CSSProperties}>
            <SaddleCloth n={r.number} size={118} />
            <div className="runner-name">{r.name}</div>
            {reveal && (
              <div className={`pays ${r.pays === null ? 'pays-none' : ''}`}>
                {r.pays === null ? (
                  <><span className="pays-label">No bets</span><span className="pays-sub">{final ? 'passes down' : 'rolls over'}</span></>
                ) : (
                  <><span className="pays-label">Pays</span><span className="pays-value mono">{money(r.pays)}</span></>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function RaceVideo({ race, playing, offset }: { race: DisplayRace; playing: boolean; offset: MutableRefObject<number> }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!playing) { v.pause(); v.currentTime = 0; setEnded(false); return; }
    const sync = () => {
      const elapsed = race.startedAt ? (Date.now() + offset.current - race.startedAt) / 1000 : 0;
      if (v.duration && elapsed >= v.duration - 0.25) { setEnded(true); return; }
      if (Math.abs(v.currentTime - elapsed) > 1.5) v.currentTime = Math.max(0, elapsed);
      v.muted = false;
      v.play().catch(() => { v.muted = true; v.play().catch(() => undefined); });
    };
    if (v.readyState >= 1) sync(); else v.addEventListener('loadedmetadata', sync, { once: true });
  }, [playing, race.startedAt, offset]);

  return (
    <div className={`video-layer ${playing ? 'on' : ''}`}>
      <video ref={ref} src={race.video!.url} preload="auto" playsInline onEnded={() => setEnded(true)} />
      {playing && ended && <div className="photo-finish"><span>Photo finish…</span></div>}
    </div>
  );
}

function RacingOverlay({ state, race }: { state: DisplayState; race: DisplayRace }) {
  if (!race.video) {
    return (
      <div className="theyre-off">
        <div className="off-text">They're off!</div>
        <div className="off-track"><Logo className="off-horse" /></div>
        <div className="off-sub">Race {race.order} · {race.name}</div>
      </div>
    );
  }
  return (
    <div className="bug">
      <span className="bug-race">Race {race.order}</span>
      <span className="bug-name">{race.name}</span>
      <span className="bug-pool mono">{money(race.net)}</span>
      {state.night.theme === 'christmas' && <span className="bug-xmas">★</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
const PLACE = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

function Result({ state, race }: { state: DisplayState; race: DisplayRace }) {
  const s = race.settlement;
  const order = race.result ?? [];
  const byNum = (n: number) => race.runners.find((r) => r.number === n)!;
  const winner = byNum(order[0]);
  const next = state.races.find((r) => r.status === 'pending');
  const per = useCountUp(s?.perTicket ?? 0, 1200, 600);

  let headline: React.ReactNode;
  if (!s) headline = null;
  else if (s.paidRunner === s.winner) {
    headline = (
      <div className="payout payout-win">
        <span className="payout-label">Winning tickets pay</span>
        <span className="payout-value mono">{money(per)}</span>
        <span className="payout-sub">{s.winningTickets} winning ticket{s.winningTickets === 1 ? '' : 's'} on #{s.winner}</span>
      </div>
    );
  } else if (s.paidRunner !== null) {
    const p = byNum(s.paidRunner);
    headline = (
      <div className="payout payout-pass">
        <span className="payout-label">No-one backed #{s.winner}, so {PLACE[(s.paidPlace ?? 1) - 1]} place #{p.number} {p.name} pays</span>
        <span className="payout-value mono">{money(per)}</span>
        <span className="payout-sub">{s.winningTickets} winning ticket{s.winningTickets === 1 ? '' : 's'}</span>
      </div>
    );
  } else {
    headline = (
      <div className="payout payout-roll">
        <span className="payout-label">No winning tickets</span>
        <span className="payout-value mono">{money(s.carryOut)}</span>
        <span className="payout-sub">{next ? `rolls into Race ${next.order}` : 'stays in the pot'}</span>
      </div>
    );
  }

  return (
    <div className="result">
      <header className="result-head">
        <RaceBadge race={race} total={state.totalRaces} />
        <div className="board-title">
          <div className="status-tag tag-result">Result</div>
          <h1>{race.name}</h1>
        </div>
      </header>
      <div className="result-body">
        <div className="winner-card">
          <div className="winner-tag">Winner</div>
          <SaddleCloth n={winner.number} size={260} className="winner-cloth" />
          <div className="winner-name">{winner.name}</div>
        </div>
        <div className="result-side">
          {headline}
          <ol className="placings">
            {order.slice(1, 4).map((n, i) => (
              <li key={n} style={{ '--i': i } as CSSProperties}>
                <span className="place">{PLACE[i + 1]}</span>
                <SaddleCloth n={n} size={72} />
                <span className="place-name">{byNum(n).name}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

function Finale({ state }: { state: DisplayState }) {
  const xmas = state.night.theme === 'christmas';
  const winners = state.races.filter((r) => r.winner);
  // More than two rows of winners: shrink the header and stats so every race fits on screen.
  return (
    <div className={`finale ${winners.length > 8 ? 'finale-compact' : ''}`}>
      <div className="finale-head">
        <Logo className="logo-md" hat={xmas} />
        <h1>{xmas ? 'Merry Christmas!' : "That's a wrap!"}</h1>
      </div>
      <div className="stats">
        <Stat label="Tickets sold" value={String(state.totals.tickets)} />
        <Stat label="Paid out" value={money(state.totals.paidOut)} />
        {state.totals.charity > 0 && <Stat label="For charity" value={money(state.totals.charity)} hot />}
      </div>
      <div className="winners-head">Tonight's winners</div>
      <div className="winners-row">
        {winners.map((r, i) => (
          <div className="winners-cell" key={r.id} style={{ '--i': i } as CSSProperties}>
            <span className="winners-race">R{r.order}</span>
            <SaddleCloth n={r.winner!} size={winners.length > 8 ? 52 : 64} />
            <span className="winners-name">{r.winnerName}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, hot }: { label: string; value: string; hot?: boolean }) {
  return (
    <div className={`stat ${hot ? 'stat-hot' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value mono">{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function Ticker({ state }: { state: DisplayState }) {
  const stake = money(state.night.stake);
  const xmas = state.night.theme === 'christmas';
  const items: string[] = [];
  const next = state.races.find((r) => r.status === 'pending');
  switch (state.phase) {
    case 'welcome': items.push(`${stake} a ticket`, 'Pick a runner, pay the host, keep your ticket', 'Payouts revealed before every race'); break;
    case 'betting': items.push(`Betting open · ${stake} a ticket`, 'Pay the host, keep your ticket', 'Payouts revealed when betting closes'); break;
    case 'closed': items.push('Betting closed', 'Race starting soon'); break;
    case 'result': items.push('Winners paid on presentation of ticket', next ? `Next up: Race ${next.order} · ${next.name}` : 'That was the final race'); break;
    case 'finale': items.push('Thanks for playing'); break;
  }
  if (state.rollover > 0 && state.phase !== 'finale') items.push(`Rollover ${money(state.rollover)}`);
  if (state.night.charityPct > 0) items.push(`${state.night.charityPct}% of every pool goes to charity`);
  if (xmas) items.push('Merry Christmas');
  const line = items.join('  ★  ') + '  ★  ';
  return (
    <div className="ticker" aria-hidden>
      <div className="ticker-track"><span>{line.repeat(4)}</span><span>{line.repeat(4)}</span></div>
    </div>
  );
}

function useCountUp(target: number, ms = 800, delay = 0) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now() + delay;
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / ms));
      const e = 1 - Math.pow(1 - p, 3);
      const val = Math.round(a + (target - a) * e);
      setV(target % 100 === 0 && a % 100 === 0 ? Math.round(val / 100) * 100 : val);
      if (p < 1) raf = requestAnimationFrame(tick); else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, delay]);
  return v;
}
