import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bet, Overview } from '../../../shared/types.ts';
import { api, ApiError } from '../shared/api.ts';
import { money } from '../shared/money.ts';
import { nextLabel } from '../shared/phases.ts';
import { SaddleCloth } from '../shared/SaddleCloth.tsx';
import {
  connect, dotsFor, isReady, loadSettings, printTickets, reconnect, saveSettings, SIZES, supports, WIDTHS,
  type PrinterMode, type PrinterSettings, type TicketInfo,
} from './printer.ts';
import { toast } from './toast.tsx';

interface SaleResult {
  tickets: Bet[];
  race: { id: string; order: number; name: string };
  runner: { number: number; name: string };
}
interface Sale {
  key: string;
  tickets: TicketInfo[];
  ids: string[];
  runner: number;
  voided: boolean;
  printed: boolean | null; // null = printing
}

// Short beeps so the seller can work without looking at the screen.
let audioCtx: AudioContext | null = null;
function beep(ok: boolean) {
  try {
    audioCtx ??= new AudioContext();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = ok ? 1320 : 220;
    o.type = ok ? 'sine' : 'square';
    g.gain.setValueAtTime(0.15, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + (ok ? 0.12 : 0.4));
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + (ok ? 0.12 : 0.4));
  } catch { /* no audio */ }
}

const newId = (): string => crypto.randomUUID();
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

export function Till({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const [printer, setPrinter] = useState<PrinterSettings>(loadSettings);
  const [printerName, setPrinterName] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [sales, setSales] = useState<Sale[]>([]);
  const [pending, setPending] = useState(0);
  const [flash, setFlash] = useState<{ text: string; ok: boolean; n: number } | null>(null);
  const [failed, setFailed] = useState<{ runner: number; count: number; clientId: string; error: string } | null>(null);
  const [stepping, setStepping] = useState(false);
  // Per-runner counts give away the odds: hidden unless the operator peeks (auto-hides after 10s).
  const [showTickets, setShowTickets] = useState(false);
  useEffect(() => {
    if (!showTickets) return;
    const t = setTimeout(() => setShowTickets(false), 10_000);
    return () => clearTimeout(t);
  }, [showTickets]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const race = ov.races.find((r) => r.id === ov.currentRaceId) ?? null;
  const open = ov.phase === 'betting' && !!race;
  // Latest values for the keyboard handler and queued sales.
  const live = useRef({ open, race, qty, printer, failed });
  live.current = { open, race, qty, printer, failed };

  /** Notes the connected printer and, when its name says which width it needs, switches to that width. */
  const connected = (name: string | null) => {
    setPrinterName(name);
    const dots = name && dotsFor(name);
    if (dots) setPrinter((p) => { if (p.dots !== 576) return p; const s = { ...p, dots }; saveSettings(s); return s; });
  };
  useEffect(() => { reconnect(printer).then(connected); }, [printer.mode]);

  const show = (text: string, ok: boolean) => setFlash((f) => ({ text, ok, n: (f?.n ?? 0) + 1 }));

  const doPrint = useCallback(async (key: string, tickets: TicketInfo[]) => {
    const p = live.current.printer;
    if (p.mode === 'off') { setSales((s) => s.map((x) => (x.key === key ? { ...x, printed: true } : x))); return; }
    try {
      await printTickets(tickets, p);
      setSales((s) => s.map((x) => (x.key === key ? { ...x, printed: true } : x)));
    } catch (e) {
      setSales((s) => s.map((x) => (x.key === key ? { ...x, printed: false } : x)));
      setPrinterName(null);
      beep(false);
      toast(`Printer problem: ${(e as Error).message}. The tickets are sold: reconnect and press Reprint.`);
    }
  }, []);

  /** Sells `count` tickets on `runner`. Retries network failures with the same id (never sells twice). */
  const sell = useCallback((runner: number, count: number, clientId = newId()) => {
    setPending((n) => n + 1);
    const job = queue.current.then(async () => {
      const { race: r } = live.current;
      if (!live.current.open || !r) { beep(false); show('Betting is not open', false); return; }
      let res: SaleResult | null = null;
      let error = '';
      for (let attempt = 0; attempt < 3 && !res; attempt++) {
        try {
          res = await api<SaleResult>('POST', '/bets', { raceId: r.id, runner, count, clientId });
        } catch (e) {
          if (e instanceof ApiError && e.status < 500) { error = e.message; break; }
          error = e instanceof ApiError ? e.message : 'No connection to the server';
          await new Promise((ok) => setTimeout(ok, 700 * (attempt + 1)));
        }
      }
      if (!res) {
        beep(false);
        show(`Not sold: ${error}`, false);
        if (!(error && /closed|not open/i.test(error))) setFailed({ runner, count, clientId, error });
        return;
      }
      setFailed((f) => (f?.clientId === clientId ? null : f));
      const tickets: TicketInfo[] = res.tickets.map((b) => ({
        raceOrder: res!.race.order, raceName: res!.race.name, runnerNumber: b.runner, runnerName: res!.runner.name,
        stake: b.stake, ticketNo: b.ticketNo, createdAt: b.createdAt,
      }));
      const key = clientId;
      setSales((s) => [{ key, tickets, ids: res!.tickets.map((b) => b.id), runner, voided: false, printed: null }, ...s].slice(0, 40));
      const nos = tickets.map((t) => t.ticketNo);
      const cash = tickets.reduce((a, t) => a + t.stake, 0);
      beep(true);
      show(`#${runner} ${res.runner.name} · ${nos.length > 1 ? `tickets ${nos[0]}–${nos[nos.length - 1]}` : `ticket ${nos[0]}`} · take ${money(cash)}`, true);
      setQty(1);
      void doPrint(key, tickets);
    }).finally(() => { setPending((n) => n - 1); void refresh(); });
    queue.current = job.catch(() => undefined);
  }, [doPrint, refresh]);

  // Keys 1-8 sell straight away. Nothing to click, nothing to confirm.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= 8 && e.key.length === 1) {
        e.preventDefault();
        sell(n, live.current.qty);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sell]);

  const setMode = (mode: PrinterMode) => {
    const s = { ...printer, mode };
    setPrinter(s); saveSettings(s); setPrinterName(null);
  };
  const pick = async () => {
    try { connected(await connect(printer)); toast('Printer connected', 'ok'); }
    catch (e) { if ((e as Error).name !== 'NotFoundError') toast((e as Error).message); }
  };
  const testPrint = () => doPrint('test', [{
    raceOrder: race?.order ?? 1, raceName: race?.name ?? 'Test race', runnerNumber: 8, runnerName: 'Test Ticket',
    stake: ov.config.stake, ticketNo: 0, createdAt: Date.now(),
  }]);
  const reprint = (s: Sale) => {
    setSales((all) => all.map((x) => (x.key === s.key ? { ...x, printed: null } : x)));
    void doPrint(s.key, s.tickets.map((t) => ({ ...t, reprint: true })));
  };
  const voidSale = async (s: Sale) => {
    const nos = s.tickets.map((t) => t.ticketNo).join(', ');
    if (!confirm(`Void ticket${s.tickets.length > 1 ? 's' : ''} ${nos}? Refund ${money(s.tickets.reduce((a, t) => a + t.stake, 0))} and tear up the printout.`)) return;
    try {
      for (const id of s.ids) await api('POST', `/bets/${id}/void`);
      setSales((all) => all.map((x) => (x.key === s.key ? { ...x, voided: true } : x)));
      toast('Voided', 'ok');
      await refresh();
    } catch (e) { toast((e as Error).message); }
  };
  const step = async () => {
    if (ov.phase === 'betting' && !confirm('Close betting and reveal the payouts on the TV?')) return;
    setStepping(true);
    try { await api('POST', '/control/advance', { expect: ov.phase }); await refresh(); }
    catch (e) { toast((e as Error).message); }
    finally { setStepping(false); }
  };

  const ready = isReady(printer) && !!printerName;
  const pendingRaces = ov.races.filter((r) => r.status === 'pending').length;
  return (
    <div className="till">
      <section className={`panel till-printer ${printer.mode === 'off' ? '' : ready ? 'ok' : 'warn'}`}>
        <strong>Printer</strong>
        <select value={printer.mode} onChange={(e) => setMode(e.target.value as PrinterMode)}>
          <option value="off">No printer</option>
          <option value="usb" disabled={!supports.usb}>USB receipt printer (direct)</option>
          <option value="serial" disabled={!supports.serial}>Bluetooth / serial receipt printer</option>
          <option value="browser">Mac print dialog (any printer)</option>
        </select>
        <select value={printer.dots} onChange={(e) => { const s = { ...printer, dots: Number(e.target.value) }; setPrinter(s); saveSettings(s); }}>
          {WIDTHS.map((w) => <option key={w.dots} value={w.dots}>{w.label}</option>)}
        </select>
        <select value={printer.size} onChange={(e) => { const s = { ...printer, size: Number(e.target.value) }; setPrinter(s); saveSettings(s); }}>
          {SIZES.map((z) => <option key={z.size} value={z.size}>{z.label}</option>)}
        </select>
        {printer.mode === 'serial' && (
          <select value={printer.baud} onChange={(e) => { const s = { ...printer, baud: Number(e.target.value) }; setPrinter(s); saveSettings(s); setPrinterName(null); }}>
            {[9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b} baud</option>)}
          </select>
        )}
        {(printer.mode === 'usb' || printer.mode === 'serial') && (
          <button className="btn btn-sm" onClick={pick}>{printerName ? 'Change printer' : 'Connect printer'}</button>
        )}
        {printer.mode !== 'off' && <button className="btn btn-sm btn-ghost" disabled={!ready} onClick={testPrint}>Test print</button>}
        <span className="till-printer-state">
          {printer.mode === 'off' ? 'Tickets will not print' : ready ? `✓ ${printerName}` : 'Not connected'}
        </span>
      </section>

      <section className="panel till-main">
        <div className="till-head">
          <div>
            <span className="eyebrow">{race ? `Race ${race.order} of ${ov.races.length}` : 'Till'}</span>
            <h2>{race?.name ?? 'No race open'}</h2>
            <span className={`till-status ${open ? 'open' : ''}`}>
              {open ? '● Betting open: press 1–8 to sell' : ov.phase === 'welcome' ? 'Start the night to open betting' : 'Betting is closed'}
            </span>
          </div>
          <div className="till-qty" role="group" aria-label="Tickets per sale">
            <span>Tickets per sale</span>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={`btn btn-sm ${qty === n ? 'on' : ''}`} onClick={() => setQty(n)}>{n}</button>
            ))}
          </div>
          <button className={`btn btn-sm till-peek ${showTickets ? 'on' : ''}`} onClick={() => setShowTickets((v) => !v)}
            title={showTickets ? 'Hide tickets per runner' : 'Show tickets per runner for 10 seconds'}>
            {showTickets ? '🙈 Hide tickets' : '👁 Show tickets'}
          </button>
          <button className="btn btn-hot btn-lg" disabled={stepping || ov.phase === 'finale' || !ov.races.length} onClick={step}>
            {nextLabel(ov.phase, pendingRaces > 0)} →
          </button>
        </div>

        {flash && <div key={flash.n} className={`till-flash ${flash.ok ? 'ok' : 'bad'}`}>{flash.text}{pending > 0 && <em> · {pending} in progress</em>}</div>}
        {failed && (
          <div className="till-flash bad">
            Sale of {failed.count} × #{failed.runner} not confirmed ({failed.error}).
            <button className="btn btn-sm" onClick={() => sell(failed.runner, failed.count, failed.clientId)}>Retry (never sells twice)</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setFailed(null)}>Dismiss</button>
          </div>
        )}

        <div className={`till-grid ${open ? '' : 'closed'}`}>
          {(race?.runners ?? []).map((r) => (
            <button key={r.number} className="till-runner" disabled={!open} onClick={() => sell(r.number, qty)}>
              <kbd>{r.number}</kbd>
              <SaddleCloth n={r.number} size={64} />
              <span className="till-runner-name">{r.name}</span>
              {showTickets && <span className="till-runner-count mono">{(() => { const n = race?.units[r.number] ?? 0; return `${n} ticket${n === 1 ? '' : 's'}`; })()}</span>}
            </button>
          ))}
        </div>
      </section>

      <section className="panel till-sales">
        <h3>This till's sales</h3>
        {!sales.length ? <p className="help">Sales from this computer appear here, with Reprint and Void.</p> : (
          <table className="table">
            <tbody>
              {sales.map((s) => (
                <tr key={s.key} className={s.voided ? 'voided' : ''}>
                  <td className="mono">{s.tickets.map((t) => t.ticketNo).join(', ')}</td>
                  <td><SaddleCloth n={s.runner} size={22} /> {s.tickets[0]?.runnerName}</td>
                  <td className="mono">R{s.tickets[0]?.raceOrder}</td>
                  <td>{s.voided ? 'Voided' : s.printed === null ? 'Printing…' : s.printed ? '✓ Printed' : '⚠ Not printed'}</td>
                  <td className="till-actions">
                    {!s.voided && <button className="btn btn-sm" onClick={() => reprint(s)}>Reprint</button>}
                    {!s.voided && open && race && s.tickets[0]?.raceOrder === race.order && (
                      <button className="btn btn-sm btn-danger-ghost" onClick={() => voidSale(s)}>Void</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
