// Photos for every professor in src/data/{fisher,engineering,asc,health}Faculty.json. Writes src/data/facultyPhotos.json:
//   fisher: { "name.#": "https://...jpg" }  headshot from the person's public Fisher profile page (preferred)
//   opic:   ["name.#", ...]                 people with a photo in OPIC (opic.osu.edu), Ohio State's self-service
//                                           avatar service: the person uploads it themselves; opted out = a buckeye leaf
// Only links/usernames are stored, never images. Everyone else gets initials in the app (src/lib/facultyPhoto.ts).
// Run after refreshing the faculty data: npm run build:faculty-photos

import fs from 'node:fs';
import path from 'node:path';
import { lookupFisherHeadshot } from '../src/lib/advisorPhoto';

const root = path.resolve(import.meta.dirname, '..');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(root, 'src/data', f), 'utf8')).faculty as {
  profileUrl?: string | null;
  email?: string | null;
}[];
const usernameOf = (email?: string | null) => email?.toLowerCase().match(/^([a-z-]+\.[0-9]+)@(buckeyemail\.)?osu\.edu$/)?.[1];

const fisherPeople = read('fisherFaculty.json');
const fisherUsernames = [
  ...new Set(
    fisherPeople
      .flatMap((p) => [p.profileUrl?.match(/\/people\/([a-z-]+\.[0-9]+)$/)?.[1], usernameOf(p.email)])
      .filter((u): u is string => !!u),
  ),
].sort();
const everyone = [
  ...new Set(
    ['fisherFaculty.json', 'engineeringFaculty.json', 'ascFaculty.json', 'healthFaculty.json']
      .flatMap(read)
      .map((p) => usernameOf(p.email))
      .filter((u): u is string => !!u),
  ),
].sort();

// OPIC answers 200 with the photo, or redirects to the buckeye leaf when there's none.
async function hasOpicPhoto(u: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`https://opic.osu.edu/${u}?aspect=p&width=150`, {
        method: 'HEAD',
        redirect: 'manual',
        headers: { 'User-Agent': 'BuckAI-faculty-photos' },
        signal: AbortSignal.timeout(10000),
      });
      return res.status === 200 && (res.headers.get('content-type') ?? '').startsWith('image/');
    } catch {
      // retry once
    }
  }
  return false;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

const fisher: Record<string, string> = {};
await pool(fisherUsernames, 4, async (u) => {
  const url = await lookupFisherHeadshot(u);
  if (url) fisher[u] = url;
});

const opic: string[] = [];
let done = 0;
await pool(everyone, 6, async (u) => {
  if (await hasOpicPhoto(u)) opic.push(u);
  if (++done % 500 === 0) console.log(`  OPIC: ${done}/${everyone.length}`);
});

const out = {
  fisher: Object.fromEntries(Object.entries(fisher).sort(([a], [b]) => a.localeCompare(b))),
  opic: opic.sort(),
};
fs.writeFileSync(path.join(root, 'src/data/facultyPhotos.json'), JSON.stringify(out) + '\n');
const any = new Set([...Object.keys(out.fisher), ...out.opic]);
console.log(
  `Fisher profiles: ${Object.keys(out.fisher).length}/${fisherUsernames.length} with a headshot. ` +
    `OPIC: ${out.opic.length}/${everyone.length} with a photo. Anyone with a photo: ${[...everyone].filter((u) => any.has(u)).length}/${everyone.length}.`,
);
