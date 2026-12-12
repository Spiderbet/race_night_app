// Dev helper: fills a running server with demo races.  node scripts/seed.ts [baseUrl] [password] [video.mp4]
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

const [base = 'http://localhost:8080', password = 'racenight', video] = process.argv.slice(2);
const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
const { token } = await login.json();
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
};
const races: [string, string[]][] = [
  ['The Sleigh Bell Stakes', ['Rudolph Runs Riot', 'Mince Pie Missile', 'Jingle Jockey', 'Tinsel Turbo', 'Sprout Sprinter', 'Blitzen Bolt', 'Pudding Thunder', 'Snowball Express']],
  ['Mistletoe Mile', ['Cracker Jack', 'Mistletoe Miracle', 'Figgy Flyer', 'Elf Assessment', 'Yule Be Sorry', 'Brandy Butter', 'Prancer Dancer', 'Mulled Mischief']],
  ['The Turkey Trot Handicap', ['Holly Go Lightly', 'Frosty Footwork', 'Gingerbread Gallop', 'Advent Ace', 'Bauble Trouble', 'Stocking Filler', 'Turkey Trot', 'Northern Lights']],
  ['Boxing Day Derby', ['Silent Knight', 'Carol Singer', 'Chestnut Charger', 'Boxing Day Belle', 'Eggnog Eddie', 'Wrapping Rapper', 'Donner Party', 'Fairy Light Flash']],
];
for (const [name, names] of races) {
  const order = [1, 2, 3, 4, 5, 6, 7, 8].sort(() => Math.random() - 0.5);
  const r = await call('POST', '/admin/races', { name, runners: names.map((n, i) => ({ number: i + 1, name: n })), result: order });
  if (video) {
    const t = await call('POST', `/admin/races/${r.id}/video/upload-url`, { fileName: basename(video), contentType: 'video/mp4' });
    const headers = { ...t.headers };
    if (headers.Authorization) headers.Authorization = `Bearer ${token}`;
    const url = t.uploadUrl.startsWith('http') ? t.uploadUrl : base + t.uploadUrl;
    const up = await fetch(url, { method: 'PUT', headers, body: await readFile(video) });
    if (!up.ok) throw new Error(`upload ${up.status}`);
    await call('PUT', `/admin/races/${r.id}/video`, { objectPath: t.objectPath, fileName: basename(video), durationSec: Number(process.env.VIDEO_SECONDS ?? 12) });
  }
  console.log(`+ ${name}`);
}
