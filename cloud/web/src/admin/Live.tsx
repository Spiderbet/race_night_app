import { useEffect, useState } from 'react';
import type { AdminRace, Bet, Overview } from '../../../shared/types.ts';
import { PHASES } from '../../../shared/types.ts';
import { api } from '../shared/api.ts';
import { money } from '../shared/money.ts';
import { nextLabel, PHASE_LABEL } from '../shared/phases.ts';
import { SaddleCloth } from '../shared/SaddleCloth.tsx';
import { toast } from './toast.tsx';

const RAIL = PHASES.filter((p) => p !== 'finale');

export function Live({ ov, refresh, goRaces }: { ov: Overview; refresh: () => Promise<void>; goRaces: () => void }) {
  const [busy, setBusy] = useState(false);
  const race = ov.races.find((r) => r.id === ov.currentRaceId) ?? null;
  const pending = ov.races.filter((r) => r.status === 'pending');
  const upcoming = ov.phase === 'welcome' || ov.phase === 'result' ? pending[0] ?? null : null;
  const s = ov.state;

  const step = async (dir: 'advance' | 'back') => {
    if (dir === 'back' && !confirm('Undo the last step?')) return;
    if (dir === 'advance' && ov.phase === 'betting' && !confirm('Close betting and reveal the payouts on the TV?')) return;
    setBusy(true);
    try { await api('POST', `/control/${dir}`, { expect: ov.phase }); await refresh(); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };

  const announce = async (action: 'replay' | 'stop') => {
    try { await api('POST', '/control/announce', { action }); } catch (e) { toast((e as Error).message); }
  };

  const warnings: string[] = [];
  const check = race && (ov.phase === 'betting' || ov.phase === 'closed') ? race : upcoming;
  if (check && !check.result.length) warnings.push(`Race ${check.order} has no finishing order yet.`);
  if (check && !check.video) warnings.push(`Race ${check.order} has no video. The TV will show "They're off!" and you'll need to show the result yourself.`);
  if (!ov.races.length) warnings.push('No races yet. Add some in the Races tab.');

  return (
    <div className="live">
      <section className="panel control">
        <ol className="rail">
          {RAIL.map((p) => (
            <li key={p} className={p === ov.phase ? 'on' : PHASES.indexOf(p) < PHASES.indexOf(ov.phase) ? 'done' : ''}>{PHASE_LABEL[p]}</li>
          ))}
        </ol>
        <div className="control-main">
          <div className="control-now">
            <span className="eyebrow">{ov.phase === 'finale' ? 'All done' : race ? `Race ${race.order} of ${ov.races.length}` : upcoming ? `Up next: race ${upcoming.order}` : 'Race night'}</span>
            <h2>{race?.name ?? upcoming?.name ?? (ov.phase === 'finale' ? 'Night complete' : 'Ready when you are')}</h2>
          </div>
          <div className="control-buttons">
            <button className="btn btn-hot btn-xl" disabled={busy || ov.phase === 'finale' || !ov.races.length} onClick={() => step('advance')}>
              {nextLabel(ov.phase, pending.length > 0)} →
            </button>
            <button className="btn btn-ghost" disabled={busy || !['closed', 'racing', 'result'].includes(ov.phase)} onClick={() => step('back')}>Undo step</button>
            {s.host?.enabled && (
              <span className="host-controls">
                <button className="btn btn-sm" onClick={() => announce('replay')}>🔊 Replay host</button>
                <button className="btn btn-sm btn-ghost" onClick={() => announce('stop')}>Stop host</button>
              </span>
            )}
          </div>
        </div>
        {warnings.length > 0 && (
          <div className="warnings">
            {warnings.map((w) => <div key={w}>{w}</div>)}
            {ov.races.length > 0 && <button className="link" onClick={goRaces}>Fix in Races →</button>}
          </div>
        )}
      </section>

      <div className="live-grid">
        {race ? <RacePanel ov={ov} race={race} /> : <section className="panel empty">No race is running. Hit the button above to start.</section>}
        <section className="panel">
          <h3>Money</h3>
          <dl className="kv">
            <dt>Tickets this race</dt><dd>{s.race?.tickets ?? 0}</dd>
            <dt>New money</dt><dd>{money(s.race?.newMoney ?? 0)}</dd>
            <dt>Rollover in</dt><dd>{money(s.race?.carryIn ?? s.rollover)}</dd>
            {ov.config.charityPct > 0 && <><dt>Charity ({ov.config.charityPct}%)</dt><dd>{money(s.race?.charity ?? 0)}</dd></>}
            <dt className="strong">Pool</dt><dd className="strong">{money(s.race?.net ?? 0)}</dd>
          </dl>
          <dl className="kv kv-night">
            <dt>Tickets tonight</dt><dd>{s.totals.tickets}</dd>
            <dt>Taken tonight</dt><dd>{money(s.totals.newMoney)}</dd>
            <dt>Paid out</dt><dd>{money(s.totals.paidOut)}</dd>
            {s.totals.charity > 0 && <><dt>Charity</dt><dd>{money(s.totals.charity)}</dd></>}
          </dl>
        </section>
      </div>

      {race && <Tickets ov={ov} race={race} refresh={refresh} />}
      <Ledger ov={ov} />
    </div>
  );
}

function RacePanel({ ov, race }: { ov: Overview; race: AdminRace }) {
  const net = ov.state.race?.net ?? 0;
  const st = race.settlement;
  return (
    <section className="panel">
      <h3>Runners <span className="hint">{ov.phase === 'betting' ? 'payouts stay hidden on the TV until you close betting' : ''}</span></h3>
      <table className="runner-table">
        <thead><tr><th /><th>Runner</th><th>Tickets</th><th>Pays if wins</th><th>Finish</th></tr></thead>
        <tbody>
          {race.runners.map((r) => {
            const u = race.units[r.number] ?? 0;
            const pays = u ? Math.floor(net / u / ov.config.roundTo) * ov.config.roundTo : null;
            const pos = race.result.indexOf(r.number);
            return (
              <tr key={r.number} className={st?.paidRunner === r.number ? 'win' : ''}>
                <td><SaddleCloth n={r.number} size={36} /></td>
                <td className="strong">{r.name}</td>
                <td className="num">{u}</td>
                <td className="num">{pays === null ? '-' : money(pays)}</td>
                <td className="num muted">{pos >= 0 ? pos + 1 : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {st && (
        <div className="settle-note">
          {st.paidRunner === null
            ? `No winning tickets. ${money(st.carryOut)} rolls over.`
            : `Pay ${money(st.perTicket)} per ticket on #${st.paidRunner} (${st.winningTickets} ticket${st.winningTickets === 1 ? '' : 's'}, ${money(st.paid)} total).${st.carryOut ? ` ${money(st.carryOut)} rounding rolls on.` : ''}`}
        </div>
      )}
    </section>
  );
}

function Tickets({ ov, race, refresh }: { ov: Overview; race: AdminRace; refresh: () => Promise<void> }) {
  const [bets, setBets] = useState<Bet[]>([]);
  const canVoid = ov.phase === 'betting';
  useEffect(() => {
    api<{ bets: Bet[] }>('GET', `/bets?raceId=${race.id}`).then((r) => setBets(r.bets)).catch(() => undefined);
  }, [race.id, race.tickets, ov.state.serverTime]);
  const name = (n: number) => race.runners.find((r) => r.number === n)?.name ?? '';
  return (
    <section className="panel">
      <h3>Tickets for race {race.order} <span className="hint">{bets.filter((b) => !b.voided).length} live</span></h3>
      {bets.length === 0 ? <div className="empty small">No tickets sold yet.</div> : (
        <div className="tickets">
          {bets.slice(0, 60).map((b) => (
            <div key={b.id} className={`ticket ${b.voided ? 'void' : ''}`}>
              <span className="mono">#{b.ticketNo}</span>
              <SaddleCloth n={b.runner} size={26} />
              <span className="ticket-name">{name(b.runner)}</span>
              <span className="mono muted">{new Date(b.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
              {b.voided ? <span className="chip">Void</span> : canVoid && (
                <button className="btn btn-sm btn-ghost" onClick={async () => {
                  if (!confirm(`Void ticket #${b.ticketNo}?`)) return;
                  try { await api('POST', `/bets/${b.id}/void`); await refresh(); } catch (e) { toast((e as Error).message); }
                }}>Void</button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Ledger({ ov }: { ov: Overview }) {
  if (!ov.races.length) return null;
  return (
    <section className="panel">
      <h3>Night so far</h3>
      <div className="table-wrap">
        <table className="ledger">
          <thead><tr><th>#</th><th>Race</th><th>Tickets</th><th>Pool</th><th>Winner</th><th>Paid</th><th>Per ticket</th><th>Carried</th></tr></thead>
          <tbody>
            {ov.races.map((r) => {
              const s = r.settlement;
              return (
                <tr key={r.id} className={r.status}>
                  <td className="num">{r.order}</td>
                  <td>{r.name}{r.status === 'active' && <span className="chip chip-hot">Live</span>}</td>
                  <td className="num">{r.tickets}</td>
                  <td className="num">{s ? money(s.net) : '-'}</td>
                  <td>{s ? <SaddleCloth n={s.winner} size={24} /> : ''}</td>
                  <td className="num">{s ? money(s.paid) : '-'}</td>
                  <td className="num">{s?.paidRunner ? money(s.perTicket) : s ? 'none' : '-'}</td>
                  <td className="num">{s ? money(s.carryOut) : '-'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
