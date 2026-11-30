// Headshot links for Fisher faculty, from each person's public Fisher profile page (the profileUrl or email username in
// src/data/fisherFaculty.json). Writes src/data/facultyPhotos.json: { "name.#": "https://...jpg" }.
// Only links are stored, never images. People without a headshot are left out (the app shows initials).
// Run after `npm run build:fisher-data`: npm run build:faculty-photos

import fs from 'node:fs';
import path from 'node:path';
import { lookupFisherHeadshot } from '../src/lib/advisorPhoto';

const root = path.resolve(import.meta.dirname, '..');
const fisher = JSON.parse(fs.readFileSync(path.join(root, 'src/data/fisherFaculty.json'), 'utf8'));
const usernames: string[] = [
  ...new Set<string>(
    fisher.faculty
      .flatMap((p: { profileUrl?: string | null; email?: string | null }) => [
        p.profileUrl?.match(/\/people\/([a-z-]+\.[0-9]+)$/)?.[1],
        // Faculty missing from the directory listing often still have a profile page at their username
        p.email?.toLowerCase().match(/^([a-z-]+\.[0-9]+)@osu\.edu$/)?.[1],
      ])
      .filter(Boolean),
  ),
].sort();

const photos: Record<string, string> = {};
let next = 0;
async function worker() {
  while (next < usernames.length) {
    const u = usernames[next++];
    const url = await lookupFisherHeadshot(u);
    if (url) photos[u] = url;
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

const sorted = Object.fromEntries(Object.entries(photos).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(path.join(root, 'src/data/facultyPhotos.json'), JSON.stringify(sorted, null, 1) + '\n');
console.log(`Checked ${usernames.length} Fisher profiles; ${Object.keys(sorted).length} have a headshot.`);
