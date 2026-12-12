import { useEffect, useRef, useState } from 'react';
import type { DisplayState } from '../../../shared/types.ts';

/** Live display state over SSE with polling fallback. `offset` = serverTime - localTime. */
export function useLiveState() {
  const [state, setState] = useState<DisplayState | null>(null);
  const [online, setOnline] = useState(true);
  const offset = useRef(0);

  useEffect(() => {
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let closed = false;
    const accept = (s: DisplayState) => {
      offset.current = s.serverTime - Date.now();
      setState(s);
      setOnline(true);
    };
    const fetchOnce = () =>
      fetch('/api/public/state').then((r) => r.json()).then(accept).catch(() => setOnline(false));

    const connect = () => {
      es = new EventSource('/api/public/stream');
      es.addEventListener('state', (e) => accept(JSON.parse((e as MessageEvent).data)));
      es.onopen = () => { if (poll) { clearInterval(poll); poll = null; } };
      es.onerror = () => {
        setOnline(false);
        if (!poll && !closed) poll = setInterval(fetchOnce, 3000);
      };
    };
    connect();
    // Cloud Run ends long requests eventually; EventSource reconnects by itself.
    return () => { closed = true; es?.close(); if (poll) clearInterval(poll); };
  }, []);

  return { state, online, offset };
}
