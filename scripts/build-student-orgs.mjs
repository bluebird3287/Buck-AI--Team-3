// Builds src/data/studentOrgs.json: every active registered student organization at Ohio State,
// from the Ohio Union's public directory API (the JSON behind
// https://activities.osu.edu/involvement/student-organizations/find-a-student-org/).
//
//   npm run build:student-orgs
//   node scripts/build-student-orgs.mjs --scrub-only   (re-applies the name scrub to the current file, no refresh)
//
// The directory also lists officers' and advisors' names and emails. Those are individual people,
// and this repo is public, so they are left out: students reach an org through its own email,
// website or socials, or the official listing (linked from every org).

import { readFile, writeFile } from 'node:fs/promises';

const BASE = 'https://activities.osu.edu/public/api/v1/directory';
const OUT = new URL('../src/data/studentOrgs.json', import.meta.url);
const HEADERS = { 'User-Agent': 'BuckAI student-org directory refresh', Accept: 'application/json' };

async function getJson(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return await res.json();
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
}

const clean = (s) => {
  if (s == null) return '';
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t === '' || /^(n\/?a|none|null|-)$/i.test(t) ? '' : t;
};
const url = (s) => {
  const t = clean(s);
  if (!t || /\s/.test(t) || t.includes('@')) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};
// An individual's OSU address (name.#@osu.edu): an officer, not the org. Kept out of the data.
const PERSONAL_OSU_EMAIL = /\b[a-z][a-z'-]*\.\d+@(?:buckeyemail\.)?osu\.edu\b/gi;
const email = (s) => {
  const t = clean(s).toLowerCase();
  if (new RegExp(PERSONAL_OSU_EMAIL.source, 'i').test(t)) return '';
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(t) ? t : '';
};
const text = (s) => clean(s).replace(PERSONAL_OSU_EMAIL, "an officer (email on the org's official listing)");

// Officers' and advisors' names also turn up in free text ("Contact Jane Doe for details", "email doe.12"). The detail
// record names each org's officers and advisor, so those names are replaced wherever its text mentions them. A bare OSU
// username (doe.12, with or without a domain) is an individual too: it goes, along with the name written next to it.
const PEOPLE_FIELDS = ['leader_name', 'secondary_leader_name', 'treasurer_name', 'advisor_name', 'coadvisor_name'];
const peopleOf = (d) => [...new Set(PEOPLE_FIELDS.map((k) => clean(d?.[k])).filter((n) => n.split(' ').length >= 2))];
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameRe = (n) => new RegExp(`\\b${n.split(' ').map(esc).join('\\s+')}\\b`, 'gi');
// name.# with an optional OSU domain (also typos like "@edu" and "@.osu.edu"), but not an org's own gmail like club.24@gmail.com
const HANDLE = /\b([a-z][a-z'-]*)\.(\d+)(?:@(?:buckeyemail\.)?\.?osu\.edu|@edu\b)?(?![\d@])/gi;
const NAME = "[A-Z][A-Za-z'’-]+";
const squash = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
const PHONE = /(?:\(\d{3}\)\s?|\b\d{3}[-. ])\d{3}[-. ]\d{4}\b/g;
const ROLES = 'President|Vice|Chair|Treasurer|Secretary|Advis[eo]r|Captain|Director|Officer|Leader|Founder|Coordinator';
const OFFICER_EMAIL = "an officer (email on the org's official listing)";
function scrubText(t, people) {
  if (!t) return t;
  for (const n of people) t = t.replace(nameRe(n), 'an officer');
  for (const [handle, last] of [...t.matchAll(HANDLE)]) {
    // "Jane Doe (doe.12)", "Jane Doe - doe.12", "Jane Doe at doe.12", "Jane doe.12": the name and the handle become one officer
    const pair = new RegExp(`((?:${NAME}\\s+){0,3}${NAME})(\\s*\\(\\s*|\\s*[-–]\\s*|\\s+at\\s+|\\s+)${esc(handle)}(\\s*\\))?`, 'g');
    t = t.replace(pair, (m, name, sep, close) => {
      const w = name.split(/\s+/);
      // "Boyd Panton.7": a capitalized handle right after a first name is that person's surname
      const mine = [w.slice(-1), w.slice(-2)].some((x) => squash(x.join('')) === squash(last)) || (/^\s+$/.test(sep) && /^[A-Z]/.test(handle));
      const open = sep.includes('(');
      if (mine) return open && !close ? 'an officer (' : 'an officer';
      return `${name}${sep}an officer${close ?? ''}`;
    });
    // the same person's full name elsewhere in the text ("Sam Cecil ... cecil.125")
    t = t.replace(new RegExp(`(?:${NAME}\\s+){1,2}${NAME}`, 'g'), (m) => {
      const w = m.split(/\s+/);
      return [w.slice(-1), w.slice(-2)].some((x) => squash(x.join('')) === squash(last)) ? 'an officer' : m;
    });
  }
  return t
    .replace(HANDLE, 'an officer')
    // personal phone numbers (orgs list their own email/socials, not a phone)
    .replace(PHONE, "the number on the org's official listing")
    // a full name written with that person's contact or role: "Jane Doe (614-...)", "Jane Doe (President)"
    .replace(new RegExp(`(?:${NAME}\\s+){1,2}${NAME}(?=\\s*\\((?:[^)]*(?:the number on|an officer|${ROLES})))`, 'g'), 'an officer')
    .replace(/an officer\s*\(\s*an officer\s*\)/g, 'an officer')
    .replace(new RegExp(`an officer,?\\s*(?:\\(\\s*|at:?\\s+|via email at\\s+)?${esc(OFFICER_EMAIL)}\\)?`, 'g'), OFFICER_EMAIL)
    .replace(/\ban an officer/g, 'an officer')
    .replace(/an officer(?:\s*(?:,|;|or|and|\/)\s*an officer)+/g, 'officers')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
const TEXT_FIELDS = ['purpose', 'description', 'keywords', 'meeting', 'howToJoin', 'joinWhen'];
function scrubPeople(org, people) {
  for (const f of TEXT_FIELDS) org[f] = scrubText(org[f], people);
  return org;
}
const namesLeft = (org, people) => [
  ...people.filter((n) => TEXT_FIELDS.some((f) => nameRe(n).test(org[f]))),
  ...TEXT_FIELDS.flatMap((f) => [...(org[f].match(HANDLE) ?? []), ...(org[f].match(PHONE) ?? [])]),
];

async function detailsFor(items) {
  const details = new Map();
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      try {
        details.set(item.id, await getJson(`${BASE}/org/${item.id}`));
      } catch (err) {
        console.warn(`\nno details for ${item.name}: ${err.message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  console.log(`details for ${details.size}/${items.length}`);
  return details;
}

if (process.argv.includes('--scrub-only')) {
  const data = JSON.parse(await readFile(OUT, 'utf8'));
  const details = await detailsFor(data.orgs);
  let changed = 0;
  for (const o of data.orgs) {
    const people = peopleOf(details.get(o.id));
    const before = JSON.stringify(o);
    scrubPeople(o, people);
    if (JSON.stringify(o) !== before) (changed++, console.log(`scrubbed ${o.name}`));
    if (namesLeft(o, people).length) throw new Error(`names left in ${o.name}`);
  }
  await writeFile(OUT, JSON.stringify(data) + '\n');
  console.log(`scrubbed names from ${changed} orgs`);
  process.exit(0);
}

// 1. Every active org on every campus, 100 per page (the API's max). The unfiltered search
// returns Columbus only, so each campus is listed separately.
const campuses = (await getJson(`${BASE}/campuses`)).filter((c) => c.toLowerCase() !== 'all');
const list = [];
const seen = new Set();
for (const campus of campuses) {
  for (let page = 1; ; page++) {
    const d = await getJson(`${BASE}/search?campus=${encodeURIComponent(campus)}&page=${page}&pageSize=100`);
    for (const item of d.items) if (!seen.has(item.id)) (seen.add(item.id), list.push(item));
    if (page >= d.pageCount || d.items.length === 0) break;
  }
  console.log(`${campus}: ${list.length} so far`);
}

// 2. Details per org (meetings, membership, links), a few at a time
const details = await detailsFor(list);

const MEMBERSHIP = { Y: true, N: false };
const orgs = list
  .map((item) => {
    const d = details.get(item.id) ?? {};
    const categories = [...new Set([clean(item.make_up), ...(item.secondary_make_up_list ?? []).map(clean)].filter(Boolean))];
    const description = text(d.sif_description) || text(item.purpose_statement);
    const purpose = text(item.purpose_statement);
    return scrubPeople({
      id: item.id,
      name: clean(item.display_name || item.name),
      campus: clean(item.campus) || 'Columbus',
      status: clean(item.status),
      category: clean(item.make_up),
      categories,
      audience: clean(item.grad_undergrad), // Undergraduate / Graduate / Professional / ...
      purpose,
      description: description !== purpose ? description : '',
      keywords: text(d.keywords),
      meeting: text(d.meeting_date),
      membershipType: clean(d.membership_type),
      howToJoin: text(d.membership_apply),
      joinWhen: text(d.membership_process),
      dues: MEMBERSHIP[clean(d.membership_dues).toUpperCase()] ?? null,
      email: email(d.org_email),
      website: url(d.website_url),
      instagram: url(d.instagram_url),
      facebook: url(d.facebook_url),
      twitter: url(d.twitter_url),
      otherSocial: url(d.other_social_url),
      logo: url(item.org_logo_url),
    }, peopleOf(d));
  })
  .filter((o) => o.name)
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

const leaked = orgs.filter((o) => new RegExp(PERSONAL_OSU_EMAIL.source, 'i').test(JSON.stringify(o)));
if (leaked.length) throw new Error(`personal emails left in: ${leaked.map((o) => o.name).join(', ')}`);
const named = orgs.filter((o) => namesLeft(o, peopleOf(details.get(o.id))).length);
if (named.length) throw new Error(`officer names left in: ${named.map((o) => o.name).join(', ')}`);

const out = {
  source: 'https://activities.osu.edu/involvement/student-organizations/find-a-student-org/',
  fetchedAt: new Date().toISOString().slice(0, 10),
  count: orgs.length,
  orgs,
};
await writeFile(OUT, JSON.stringify(out) + '\n');
console.log(`wrote ${orgs.length} orgs to src/data/studentOrgs.json`);
