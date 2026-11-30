// An advisor's or professor's headshot from their public college staff page — server-side only.
// Ohio State's Find People directory has no photos, so we use the college's own profile page.
// Only Fisher (the pilot) is covered: https://fisher.osu.edu/people/<name.#> shows an
// <img alt="Headshot of ..."> served from Fisher's file bucket. No page or no headshot = null (initials).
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

// Advisors and faculty use the same Fisher profile pages.
export const lookupAdvisorPhoto = lookupFisherHeadshot;
