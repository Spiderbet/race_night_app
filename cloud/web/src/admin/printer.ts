// Receipt printing from the browser (Mac till).
//
// The ticket is drawn on a canvas (same layout as the POS ticket), turned into 1-bit pixels and sent
// to an ESC/POS printer as a raster image followed by a cut. Three ways to reach the printer:
//   usb     - WebUSB, straight to a USB receipt printer (Chrome/Edge). No driver or dialog needed.
//   serial  - Web Serial, for Bluetooth or serial receipt printers paired with the Mac.
//   browser - the normal print system (any printer with a Mac driver). Each ticket is its own page,
//             so a driver set to "cut after each page" cuts every ticket. Start Chrome with
//             --kiosk-printing to skip the print dialog.

export interface TicketInfo {
  raceOrder: number;
  raceName: string;
  runnerNumber: number;
  runnerName: string;
  stake: number; // pence
  ticketNo: number;
  createdAt: number;
  reprint?: boolean;
}

export type PrinterMode = 'off' | 'usb' | 'serial' | 'browser';
export interface PrinterSettings {
  mode: PrinterMode;
  dots: number; // printable width in dots: 576 for 80 mm at 203 dpi, 512 for 80 mm at 180 dpi, 384 for 58 mm
  size: number; // text size: 1 is the standard ticket, the same physical size on every paper width
  baud: number; // serial only
}

/** Printable widths. Epson TM-T70 / TM-T88 heads are 180 dpi, so their 80 mm paper is 512 dots, not 576. */
export const WIDTHS = [
  { dots: 576, label: '80 mm paper' },
  { dots: 512, label: '80 mm paper (Epson TM-T70 / T88)' },
  { dots: 384, label: '58 mm paper' },
];
export const SIZES = [
  { size: 0.85, label: 'Small ticket' },
  { size: 1, label: 'Standard ticket' },
  { size: 1.25, label: 'Large ticket' },
  { size: 1.5, label: 'Extra large ticket' },
];
/** The width a printer needs, when its USB name tells us (null if it does not). */
export function dotsFor(printerName: string): number | null {
  return /TM-?T(70|88)/i.test(printerName) ? 512 : null;
}

const SETTINGS_KEY = 'rn.printer';
const DEFAULTS: PrinterSettings = { mode: 'off', dots: 576, size: 1, baud: 9600 };
export function loadSettings(): PrinterSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
export function saveSettings(s: PrinterSettings) { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }

// ---- drawing -----------------------------------------------------------------------------------
let logo: Promise<HTMLImageElement> | null = null;
function loadLogo() {
  logo ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { logo = null; reject(new Error('logo')); };
    img.src = '/ticket-logo.png';
  });
  return logo;
}

const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
const when = (t: number) => {
  const d = new Date(t);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${day.replace(/,/g, '')}  ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width <= max || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

/** Draws one ticket. Returns a black-and-white canvas `dots` wide. */
export async function drawTicket(t: TicketInfo, dots: number, size = 1): Promise<HTMLCanvasElement> {
  // The layout is designed in 203 dpi dots. 512-dot heads are 180 dpi, so they need fewer dots per mm.
  const k = (dots === 512 ? 180 / 203 : 1) * size;
  const font = '"Bricolage Grotesque", Arial, sans-serif';
  await Promise.all([
    document.fonts.load(`800 40px "Bricolage Grotesque"`),
    document.fonts.load(`700 26px "Bricolage Grotesque"`),
    document.fonts.load(`500 20px "Bricolage Grotesque"`),
  ]).catch(() => undefined);
  const img = await loadLogo().catch(() => null);

  const canvas = document.createElement('canvas');
  canvas.width = dots;
  canvas.height = Math.round(1400 * k);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const cx = dots / 2;
  const pad = 8 * k;
  let y = 6 * k;

  const text = (s: string, size: number, weight: number, gap = 0.18) => {
    ctx.font = `${weight} ${Math.round(size * k)}px ${font}`;
    for (const line of wrap(ctx, s, dots - pad * 2)) {
      ctx.fillText(line, cx, y);
      y += size * k * (1 + gap);
    }
  };
  const rule = () => {
    y += 4 * k;
    ctx.setLineDash([8 * k, 6 * k]);
    ctx.lineWidth = Math.max(2, 2 * k);
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(dots - pad, y); ctx.stroke();
    ctx.setLineDash([]);
    y += 12 * k;
  };

  if (img) {
    const w = 250 * k;
    const h = (img.height / img.width) * w;
    ctx.drawImage(img, cx - w / 2, y, w, h);
    y += h + 18 * k;
  }
  text(`RACE ${t.raceOrder}`, 40, 800);
  if (t.raceName) text(t.raceName, 26, 700);
  rule();
  text(`#${t.runnerNumber} ${t.runnerName}`, 50, 800, 0.08);
  y += 4 * k;
  text(`${pounds(t.stake)} to WIN`, 32, 800);
  rule();
  text(`Ticket ${t.ticketNo}`, 28, 500);
  text(when(t.createdAt), 21, 500);
  if (t.reprint) text('** REPRINT **', 22, 800);
  y += 10 * k;
  text('Keep this ticket.', 18, 500, 0.1);
  text('Winners paid on presentation.', 18, 500, 0.1);
  y += 10 * k;

  // Crop and turn into pure black and white (thermal printers have no grey).
  const out = document.createElement('canvas');
  out.width = dots;
  out.height = Math.ceil(y);
  const o = out.getContext('2d')!;
  o.drawImage(canvas, 0, 0);
  const px = o.getImageData(0, 0, out.width, out.height);
  for (let i = 0; i < px.data.length; i += 4) {
    const v = px.data[i] * 0.3 + px.data[i + 1] * 0.59 + px.data[i + 2] * 0.11 < 150 ? 0 : 255;
    px.data[i] = px.data[i + 1] = px.data[i + 2] = v;
    px.data[i + 3] = 255;
  }
  o.putImageData(px, 0, 0);
  return out;
}

// ---- ESC/POS -----------------------------------------------------------------------------------
/**
 * The ticket as an ESC/POS raster image plus a cut. With `gentle` the image goes in small bands and
 * is followed by a feed, for serial / Bluetooth printers with small buffers and often no cutter.
 * Otherwise it is one image, which a USB printer prints in a single pass without pausing for data.
 */
export function escpos(canvas: HTMLCanvasElement, gentle = false): Uint8Array {
  const w = canvas.width;
  const h = canvas.height;
  const bytesPerRow = Math.ceil(w / 8);
  const data = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const band = gentle ? 128 : 2048;
  const bands = Math.ceil(h / band);
  const out = new Uint8Array(5 + bands * 8 + bytesPerRow * h + 7);
  let n = 0;
  const put = (...b: number[]) => { out.set(b, n); n += b.length; };
  put(0x1b, 0x40, 0x1b, 0x61, 0x01); // ESC @ (reset), ESC a 1 (centre)
  for (let top = 0; top < h; top += band) {
    const rows = Math.min(band, h - top);
    put(0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8); // GS v 0
    for (let y = top; y < top + rows; y++) {
      for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4] === 0) out[n + (x >> 3)] |= 0x80 >> (x & 7);
      }
      n += bytesPerRow;
    }
  }
  if (gentle) put(0x1b, 0x64, 0x04); // ESC d 4: feed, in case there is no cutter
  put(0x1d, 0x56, 0x42, 0x00); // GS V 66 0: feed to the cutter and cut
  return out.subarray(0, n);
}
// ---- transports --------------------------------------------------------------------------------
/* Minimal WebUSB / Web Serial typings (not in TypeScript's DOM lib). */
interface UsbEndpoint { direction: 'in' | 'out'; type: string; endpointNumber: number }
interface UsbInterface { interfaceNumber: number; alternate: { interfaceClass: number; endpoints: UsbEndpoint[] } }
interface UsbDevice {
  productName?: string; manufacturerName?: string; opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>; selectConfiguration(n: number): Promise<void>; claimInterface(n: number): Promise<void>;
  transferOut(ep: number, data: Uint8Array): Promise<unknown>;
}
interface SerialPortLike {
  readable: unknown; writable: WritableStream<Uint8Array> | null;
  open(o: { baudRate: number }): Promise<void>; getInfo(): { usbProductId?: number };
}
type Nav = Navigator & {
  usb?: { requestDevice(o: { filters: object[] }): Promise<UsbDevice>; getDevices(): Promise<UsbDevice[]> };
  serial?: { requestPort(): Promise<SerialPortLike>; getPorts(): Promise<SerialPortLike[]> };
};
const nav = navigator as Nav;
export const supports = { usb: !!nav.usb, serial: !!nav.serial };

let usb: { dev: UsbDevice; ep: number } | null = null;
let serial: SerialPortLike | null = null;

async function openUsb(dev: UsbDevice) {
  if (!dev.opened) await dev.open();
  if (!dev.configuration) await dev.selectConfiguration(1);
  const ifaces = dev.configuration!.interfaces;
  // Prefer the printer-class interface (7); otherwise any interface with a bulk OUT endpoint.
  const pick = ifaces.find((i) => i.alternate.interfaceClass === 7) ?? ifaces.find((i) =>
    i.alternate.endpoints.some((e) => e.direction === 'out' && e.type === 'bulk'));
  const ep = pick?.alternate.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
  if (!pick || !ep) throw new Error('This USB device does not look like a receipt printer.');
  await dev.claimInterface(pick.interfaceNumber);
  usb = { dev, ep: ep.endpointNumber };
  return dev.productName || dev.manufacturerName || 'USB printer';
}

/** Ask the user to pick a printer (must be called from a click). Returns its name. */
export async function connect(s: PrinterSettings): Promise<string> {
  if (s.mode === 'usb') {
    if (!nav.usb) throw new Error('This browser has no USB printing. Use Google Chrome.');
    return openUsb(await nav.usb.requestDevice({ filters: [] }));
  }
  if (s.mode === 'serial') {
    if (!nav.serial) throw new Error('This browser has no serial printing. Use Google Chrome.');
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: s.baud });
    serial = port;
    return 'Serial / Bluetooth printer';
  }
  return 'Browser printing';
}

/** Reconnect to a printer picked earlier (no click needed). Returns its name, or null. */
export async function reconnect(s: PrinterSettings): Promise<string | null> {
  try {
    if (s.mode === 'usb' && nav.usb) {
      if (usb) return usb.dev.productName || 'USB printer';
      const [dev] = await nav.usb.getDevices();
      return dev ? await openUsb(dev) : null;
    }
    if (s.mode === 'serial' && nav.serial) {
      if (serial) return 'Serial / Bluetooth printer';
      const [port] = await nav.serial.getPorts();
      if (!port) return null;
      if (!port.writable) await port.open({ baudRate: s.baud });
      serial = port;
      return 'Serial / Bluetooth printer';
    }
    if (s.mode === 'browser') return 'Browser printing';
  } catch { /* fall through */ }
  return null;
}

export function isReady(s: PrinterSettings) {
  return s.mode === 'browser' || (s.mode === 'usb' && !!usb) || (s.mode === 'serial' && !!serial);
}

async function send(bytes: Uint8Array, s: PrinterSettings) {
  if (s.mode === 'usb') {
    if (!usb) throw new Error('Printer not connected.');
    try {
      await usb.dev.transferOut(usb.ep, bytes);
    } catch (e) { usb = null; throw e; }
  } else if (s.mode === 'serial') {
    if (!serial?.writable) throw new Error('Printer not connected.');
    const w = serial.writable.getWriter();
    try { await w.write(bytes); } catch (e) { serial = null; throw e; } finally { w.releaseLock(); }
  }
}

function browserPrint(canvases: HTMLCanvasElement[], s: PrinterSettings): Promise<void> {
  const mm = s.dots >= 500 ? 80 : 58;
  const printable = s.dots >= 500 ? 72 : 48;
  const pages = canvases.map((c) => {
    const hmm = Math.ceil((c.height / c.width) * printable) + 4;
    return { url: c.toDataURL('image/png'), hmm };
  });
  const tallest = Math.max(...pages.map((p) => p.hmm));
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html><head><style>
    @page { size: ${mm}mm ${tallest}mm; margin: 0 }
    html, body { margin: 0 }
    .p { width: ${mm}mm; height: ${tallest}mm; display: flex; justify-content: center; page-break-after: always; break-after: page }
    .p:last-child { page-break-after: auto; break-after: auto }
    img { width: ${printable}mm; margin-top: 2mm; image-rendering: pixelated }
  </style></head><body>${pages.map((p) => `<div class="p"><img src="${p.url}"></div>`).join('')}</body></html>`);
  doc.close();
  return new Promise((resolve) => {
    const imgs = [...doc.images];
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; })))).then(() => {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
      setTimeout(() => { frame.remove(); resolve(); }, 1000);
    });
  });
}

let queue: Promise<unknown> = Promise.resolve();
/** Prints tickets in order (one cut per ticket). Jobs queue so fast sales never interleave. */
export function printTickets(tickets: TicketInfo[], s: PrinterSettings): Promise<void> {
  const job = queue.then(async () => {
    if (s.mode === 'off' || !tickets.length) return;
    const canvases = await Promise.all(tickets.map((t) => drawTicket(t, s.dots, s.size)));
    if (s.mode === 'browser') return browserPrint(canvases, s);
    for (const c of canvases) await send(escpos(c, s.mode === 'serial'), s);
  });
  queue = job.catch(() => undefined);
  return job;
}
