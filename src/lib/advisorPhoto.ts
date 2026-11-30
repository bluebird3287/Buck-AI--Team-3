// An advisor's or professor's headshot from their public college staff page — server-side only.
// Ohio State's Find People directory has no photos, so we use the college's own profile page.
// Fisher: https://fisher.osu.edu/people/<name.#> shows an <img alt="Headshot of ..."> served from Fisher's file
// bucket. Everyone else falls back to OPIC (below). Neither = null (initials).
// Only image URLs are stored, never images: advisors' in public.advisors.photo_url, faculty's in
// src/data/facultyPhotos.json (public Fisher profile photos, like the public directory in fisherFaculty.json).

const FISHER_PEOPLE = 'https://fisher.osu.edu/people/';
const FISHER_FILES = /^https:\/\/(s3\.us-east-2\.amazonaws\.com\/files\.fisher\.osu\.edu|fisher\.osu\.edu)\//;

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'");

export async function lookupFisherHeadshot(username: string): Promise<string | null> {
  const u = username.trim().toLowerCase();
  if (!/^[a-z-]+\.[0-9]+$/.test(u)) return null;
  try {
    const res = await fetch(FISHER_PEOPLE + u, {
      headers: { Accept: 'text/html', 'User-Agent': 'BuckAI-advisor-sync' },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
      if (!/alt="Headshot of /i.test(tag)) continue;
      const src = tag.match(/\bsrc="([^"]+)"/i)?.[1];
      const url = src ? decode(src) : null;
      if (url && FISHER_FILES.test(url)) return url;
    }
    return null;
  } catch {
    return null;
  }
}

// OPIC (opic.osu.edu), Ohio State's self-service avatar service: the person uploads their own photo. It answers
// 200 with the photo, or redirects to a buckeye leaf when there's none (or they opted out).
export const opicUrl = (username: string) => `https://opic.osu.edu/${username}?aspect=p&width=150`;
export async function hasOpicPhoto(username: string): Promise<boolean> {
  const u = username.trim().toLowerCase();
  if (!/^[a-z-]+\.[0-9]+$/.test(u)) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(opicUrl(u), {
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

// An advisor's photo: their Fisher profile headshot, else their OPIC photo, else null (initials).
export async function lookupAdvisorPhoto(username: string): Promise<string | null> {
  return (await lookupFisherHeadshot(username)) ?? ((await hasOpicPhoto(username)) ? opicUrl(username.trim().toLowerCase()) : null);
}
