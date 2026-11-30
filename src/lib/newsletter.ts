// "This Week at Ohio State": a short weekly newsletter of upcoming campus events.
//
// Built on the server (GET /api/newsletter) from two public Ohio State feeds:
//   - Office of Student Life events calendar (RSS; ~10 days ahead):
//     https://activities.osu.edu/CentralCalendar/StudentLife.EventCalendar.Web.Service.RssHandler.ashx
//   - Ohio State Athletics schedule (ICS, every sport): https://ohiostatebuckeyes.com/calendar.ashx/calendar.ics
// Neither feed has event photos, so each event shows a photo of the OSU landmark that fits its category
// (public/newsletter/*.jpg, openly licensed from Wikimedia Commons; credits in PHOTO_CREDITS).
//
// One issue per week (Monday–Sunday, Eastern time). From Saturday on, the issue is next week's.
// The server rebuilds it every few hours so newly posted events show up, and the issue rolls over on its own
// each Monday: no cron job or database.

export const STUDENT_LIFE_RSS =
  'https://activities.osu.edu/CentralCalendar/StudentLife.EventCalendar.Web.Service.RssHandler.ashx';
export const ATHLETICS_ICS = 'https://ohiostatebuckeyes.com/calendar.ashx/calendar.ics';
export const STUDENT_LIFE_CALENDAR = 'https://activities.osu.edu/events.aspx';
export const ATHLETICS_CALENDAR = 'https://ohiostatebuckeyes.com/calendar';

export type NewsCategory = 'arts' | 'career' | 'civic' | 'wellness' | 'social' | 'athletics';

export const CATEGORY_LABEL: Record<NewsCategory, string> = {
  arts: 'Arts & Culture',
  career: 'Career & Learning',
  civic: 'Leadership & Service',
  wellness: 'Health & Fitness',
  social: 'Campus Life',
  athletics: 'Buckeye Athletics',
};

// One OSU landmark per category
const CATEGORY_IMAGE: Record<Exclude<NewsCategory, 'athletics'>, string> = {
  arts: '/newsletter/wexner.jpg',
  career: '/newsletter/library.jpg',
  civic: '/newsletter/orton.jpg',
  wellness: '/newsletter/rpac.jpg',
  social: '/newsletter/mirror-lake.jpg',
};
export const MASTHEAD_IMAGE = '/newsletter/oval.jpg';

export const PHOTO_CREDITS: { place: string; author: string; license: string; url: string }[] = [
  { place: 'The Oval and Thompson Library', author: 'Michael Barera', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:The_Ohio_State_University_June_2013_24_(The_Oval_and_Thompson_Library).jpg' },
  { place: 'Thompson Library', author: 'Michael Barera', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:The_Ohio_State_University_December_2013_09_(Thompson_Library).jpg' },
  { place: 'Mirror Lake', author: 'Michael Barera', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:The_Ohio_State_University_December_2013_22_(Mirror_Lake).jpg' },
  { place: 'Ohio Stadium', author: 'Lectrician2', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:Ohio_Stadium_Aerial.jpg' },
  { place: 'Schottenstein Center', author: 'JonRidinger', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:Schottenstein_Center.jpg' },
  { place: 'RPAC', author: 'Shftin2gear', license: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:RPAC_fa%C3%A7ade.jpg' },
  { place: 'Wexner Center for the Arts', author: 'Ibagli', license: 'Public domain', url: 'https://commons.wikimedia.org/wiki/File:OSU_Wexner_Center.JPG' },
  { place: 'Orton Hall', author: 'Ibagli', license: 'Public domain', url: 'https://commons.wikimedia.org/wiki/File:OSU_Orton_Hall.JPG' },
];

export interface NewsEvent {
  id: string;
  title: string;
  /** ISO start time, or YYYY-MM-DD for all-day events */
  start: string;
  allDay: boolean;
  location: string;
  summary: string;
  url: string;
  category: NewsCategory;
  image: string;
}

export interface RecurringEvent {
  title: string;
  /** e.g. "Mon–Fri" or "Mon, Wed, Fri" */
  days: string;
  location: string;
  summary: string;
  url: string;
  category: NewsCategory;
}

export interface NewsletterIssue {
  /** Monday of the issue week, YYYY-MM-DD (Eastern) */
  issueKey: string;
  /** "Nov 30 – Dec 6" */
  weekLabel: string;
  generatedAt: string;
  picks: NewsEvent[];
  games: NewsEvent[];
  allWeek: RecurringEvent[];
  more: NewsEvent[];
  /** Feeds that couldn't be read this time */
  unavailable: string[];
}

// ---------- Dates (all in Eastern time) ----------

const TZ = 'America/New_York';

/** YYYY-MM-DD of an instant, in Eastern time */
export function etDayKey(d: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return p; // en-CA formats as YYYY-MM-DD
}
const keyToUtcNoon = (key: string) => new Date(`${key}T12:00:00Z`);
const addDays = (key: string, n: number) => {
  const d = keyToUtcNoon(key);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekdayOf = (key: string) => keyToUtcNoon(key).getUTCDay(); // 0 = Sun
const from_ = (today: string, monday: string) => (today < monday ? today : monday);
const shortDate = (key: string) => keyToUtcNoon(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The issue's Monday and the days it covers (today through Sunday; from Saturday on, next week). */
export function issueWindow(now: Date) {
  const today = etDayKey(now);
  const wd = weekdayOf(today);
  const monday = wd === 6 ? addDays(today, 2) : wd === 0 ? addDays(today, 1) : addDays(today, 1 - wd);
  const sunday = addDays(monday, 6);
  // On a weekend, "from" is today, so the issue also keeps what's left of the weekend
  return { issueKey: monday, from: today, to: sunday, weekLabel: `${shortDate(from_(today, monday))} – ${shortDate(sunday)}` };
}

// ---------- Text helpers ----------

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…', eacute: 'é', egrave: 'è', aacute: 'á', ntilde: 'ñ', bull: '•', middot: '·', trade: '™', reg: '®', copy: '©',
};
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);
}
const stripHtml = (html: string) =>
  decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|li|div|h\d)>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** Split into sentences without breaking on "a.m.", "p.m.", "Dr." or initials */
function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?]+(?=\s+[A-Z“"(]|\s*$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(Math.max(0, m.index - 4), m.index);
    if (/(\b[ap]\.m|\b[A-Z]|\bDr|\bSt|\bAve|\bvs)$/i.test(before)) continue;
    out.push(text.slice(start, m.index + m[0].length));
    start = m.index + m[0].length;
  }
  if (start < text.length) out.push(text.slice(start));
  return out.map((x) => x.trim()).filter(Boolean).map((x) => x + ' ');
}

/** First sentence or two, at most ~150 characters */
function condense(text: string, max = 150): string {
  if (!text) return '';
  const sentences = sentencesOf(text);
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > max) break;
    out += s;
  }
  out = out.trim();
  if (!out) out = text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text;
  return out;
}

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() : '';
};

// ---------- Student Life RSS ----------

interface RawEvent {
  title: string;
  start: string;
  location: string;
  url: string;
  subjects: string[];
  description: string;
}

export function parseStudentLifeRss(xml: string): RawEvent[] {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? [];
  return items.map((it) => ({
    title: decodeEntities(tag(it, 'title')).replace(/\s+/g, ' ').trim(),
    start: tag(it, 'ev:startdate'),
    location: decodeEntities(tag(it, 'ev:location')).replace(/\s+/g, ' ').trim(),
    url: decodeEntities(tag(it, 'link')).replace(/^http:/, 'https:'),
    subjects: [...it.matchAll(/<dc:subject>([\s\S]*?)<\/dc:subject>/g)].map((m) => decodeEntities(m[1]).trim()),
    description: stripHtml(tag(it, 'content:encoded')),
  })).filter((e) => e.title && e.start);
}

// Checked in order; the feed's own subject tags first, then words in the title
const CATEGORY_RULES: [Exclude<NewsCategory, 'athletics'>, RegExp, RegExp][] = [
  ['social', /^(esports|gaming|trading card games)$/, /\b(esports|game night|pok[eé]mon|trivia|tournament|pvp)\b/],
  ['wellness', /^(recreational sports|health and wellness|fitness|group fitness|student wellness center|counseling and consultation service|wellness)$/, /\b(fitness|yoga|skate|vaccine|clinic|volleyball|wellness)\b/],
  ['arts', /^(music|dance|movies|arts|theatre|intercultural)$/, /\b(concert|live|jam session|listening party|film|exhibit|gallery|performance)\b/],
  ['civic', /^(leadership & community engagement|community service\/outreach|politics|service|honorary)$/, /\b(vot(e|ers?|ing)|volunteer|civic|leadership)\b/],
  ['career', /^(professional\/personal development|workshops|#professional development|career)$/, /\b(career|resume|workshop|study session|internship|research)\b/],
];
function categoryOf(subjects: string[], title: string): Exclude<NewsCategory, 'athletics'> {
  const tags = subjects.map((x) => x.toLowerCase());
  // A game night is campus life even when it's tagged as a sport
  if (CATEGORY_RULES[0][2].test(title.toLowerCase())) return 'social';
  for (const [cat, tagRe] of CATEGORY_RULES) if (tags.some((t) => tagRe.test(t))) return cat;
  for (const [cat, , titleRe] of CATEGORY_RULES) if (titleRe.test(title.toLowerCase())) return cat;
  return 'social';
}

/** Higher = better pick for students */
function score(e: RawEvent): number {
  const s = e.subjects.map((x) => x.toLowerCase());
  const has = (re: RegExp) => s.some((x) => re.test(x));
  let n = 0;
  if (has(/^featured$/)) n += 6;
  if (has(/student activities|ouab|the ohio union|studentactivities/)) n += 3;
  // Run by a university office (not posted by a student org)
  if (has(/^(buckeye commons|recreational sports|student wellness center|counseling and consultation service|student life|disability services|leadership & community engagement)$/)) n += 2;
  const forStudents = has(/^students \(/);
  if (forStudents) n += 2;
  if (!forStudents && has(/faculty\/staff|graduate\/professional/)) n -= 3;
  if (has(/^(social|music|dance|food|movies|family friendly|intercultural)$/)) n += 1;
  if (/^virtual$/i.test(e.location)) n -= 1;
  if (/pre-registration required|training location/i.test(e.location)) n -= 2;
  return n;
}

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function dayRange(keys: string[]): string {
  const idx = [...new Set(keys.map((k) => (weekdayOf(k) + 6) % 7))].sort((a, b) => a - b);
  if (idx.length === 7) return 'Every day';
  const consecutive = idx.every((d, i) => i === 0 || d === idx[i - 1] + 1);
  if (consecutive && idx.length >= 3) return `${DAY_ORDER[idx[0]]}–${DAY_ORDER[idx[idx.length - 1]]}`;
  return idx.map((d) => DAY_ORDER[d]).join(', ');
}

// ---------- Athletics ICS ----------

function icsDate(v: string): { start: string; allDay: boolean } | null {
  // 20261202T233000Z, or 20261105 (all day)
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  if (!m[4]) return { start: `${m[1]}-${m[2]}-${m[3]}`, allDay: true };
  return { start: `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? 'Z' : ''}`, allDay: false };
}

export function parseAthleticsIcs(ics: string, from: string, to: string): NewsEvent[] {
  const text = ics.replace(/\r\n[ \t]/g, '').replace(/\r/g, '');
  const out: NewsEvent[] = [];
  for (const block of text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? []) {
    const field = (name: string) => block.match(new RegExp(`^${name}(?:;[^:\\n]*)?:(.*)$`, 'm'))?.[1]?.trim() ?? '';
    const when = icsDate(field('DTSTART'));
    if (!when) continue;
    const key = when.allDay ? when.start : etDayKey(new Date(when.start));
    if (key < from || key > to) continue;
    const location = field('LOCATION').replace(/\\,/g, ',').replace(/\\n/g, ' ').trim();
    // Home games only: they're the ones students can walk to
    if (!/^,?\s*Columbus, Ohio\b/i.test(location) && !/^,\s*\S/.test(location)) continue;
    const venue = location.replace(/^,?\s*Columbus, Ohio,?\s*/i, '').replace(/^,\s*/, '').trim() || 'Columbus';
    const [name, ...promo] = field('SUMMARY')
      .replace(/\\,/g, ',')
      .replace(/^\[[A-Z]\]\s*/, '')
      .replace(/^Ohio State\s+/, '')
      .replace(/\s{2,}/g, ' ')
      .split(/\s+-\s+/);
    out.push({
      id: `ath-${field('UID') || name}-${when.start}`,
      title: name.trim(),
      start: when.start,
      allDay: when.allDay,
      location: venue,
      summary: promo.join(' · ').replace(/\s*\|.*$/, '').trim(),
      url: decodeEntities(field('URL')).replace('admin.ohiostatebuckeyes.com', 'ohiostatebuckeyes.com') || ATHLETICS_CALENDAR,
      category: 'athletics',
      image: /ohio stadium/i.test(venue) ? '/newsletter/stadium.jpg' : '/newsletter/arena.jpg',
    });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- The issue ----------

export function buildIssue(opts: { rss: string | null; ics: string | null; now?: Date }): NewsletterIssue {
  const now = opts.now ?? new Date();
  const { issueKey, from, to, weekLabel } = issueWindow(now);
  const unavailable: string[] = [];
  if (opts.rss == null) unavailable.push('Student Life events');
  if (opts.ics == null) unavailable.push('Ohio State Athletics');

  // Upcoming Student Life events, one per time + place (the feed sometimes lists an event twice)
  const seenSlot = new Set<string>();
  const upcoming = (opts.rss ? parseStudentLifeRss(opts.rss) : [])
    .map((e) => ({ ...e, key: etDayKey(new Date(e.start)) }))
    .filter((e) => e.key >= from && new Date(e.start).getTime() >= now.getTime() - 3 * 3600_000)
    .filter((e) => {
      const slot = `${e.start}|${e.location.toLowerCase()}`;
      if (seenSlot.has(slot)) return false;
      seenSlot.add(slot);
      return true;
    });
  type Ev = (typeof upcoming)[number];

  // Anything that repeats on 3+ days (in the whole feed) goes in "All week long", once
  const byTitle = new Map<string, Ev[]>();
  for (const e of upcoming) {
    const k = e.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    byTitle.set(k, [...(byTitle.get(k) ?? []), e]);
  }
  const allWeek: RecurringEvent[] = [];
  const oneOffs: Ev[] = [];
  for (const all of byTitle.values()) {
    const group = all.filter((e) => e.key <= to);
    if (group.length === 0) continue;
    const days = new Set(group.map((e) => e.key));
    if (new Set(all.map((e) => e.key)).size >= 3) {
      const first = group[0];
      allWeek.push({
        title: first.title,
        days: dayRange([...days]),
        location: first.location,
        summary: condense(first.description, 110),
        url: first.url,
        category: categoryOf(first.subjects, first.title),
      });
    } else {
      // A two-day event shows once, on its first day
      oneOffs.push(group[0]);
    }
  }

  const toNews = (e: Ev): NewsEvent => {
    const category = categoryOf(e.subjects, e.title);
    return {
      id: e.url || `${e.title}-${e.start}`,
      title: e.title,
      start: e.start,
      allDay: false,
      location: e.location,
      summary: condense(e.description),
      url: e.url || STUDENT_LIFE_CALENDAR,
      category,
      image: CATEGORY_IMAGE[category],
    };
  };

  // Top picks: best-scored, at most one per category so the issue covers more of campus life
  const ranked = [...oneOffs].sort((a, b) => score(b) - score(a) || a.start.localeCompare(b.start));
  const picks: NewsEvent[] = [];
  const usedCat = new Set<NewsCategory>();
  for (const e of ranked) {
    if (picks.length >= 4) break;
    if (score(e) < 0) continue;
    const n = toNews(e);
    if (usedCat.has(n.category)) continue;
    usedCat.add(n.category);
    picks.push(n);
  }
  const pickedIds = new Set(picks.map((p) => p.id));
  picks.sort((a, b) => a.start.localeCompare(b.start));

  const more = oneOffs
    .filter((e) => score(e) >= -1)
    .map(toNews)
    .filter((n) => !pickedIds.has(n.id))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 6);

  const games = opts.ics ? parseAthleticsIcs(opts.ics, from, to).filter((g) => g.allDay || new Date(g.start) >= now).slice(0, 5) : [];

  return {
    issueKey,
    weekLabel,
    generatedAt: now.toISOString(),
    picks,
    games,
    allWeek: allWeek.slice(0, 4),
    more,
    unavailable,
  };
}

/** Fetch both feeds and build this week's issue (server only) */
export async function fetchIssue(now = new Date()): Promise<NewsletterIssue> {
  const get = async (url: string) => {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'BuckAI weekly campus newsletter', Accept: 'application/rss+xml, text/calendar, */*' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`${res.status}`);
      return (await res.text()).replace(/^﻿/, '');
    } catch (err) {
      console.warn(`[newsletter] couldn't read ${url}: ${(err as Error).message}`);
      return null;
    }
  };
  const [rss, ics] = await Promise.all([get(STUDENT_LIFE_RSS), get(ATHLETICS_ICS)]);
  return buildIssue({ rss, ics, now });
}

// ---------- Display helpers (browser) ----------

export function formatWhen(e: { start: string; allDay: boolean }): string {
  if (e.allDay) {
    return keyToUtcNoon(e.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  const d = new Date(e.start);
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: TZ });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ }).replace(':00', '');
  return `${day} · ${time}`;
}
