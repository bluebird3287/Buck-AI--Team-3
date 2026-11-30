import photos from '../data/facultyPhotos.json';

// A professor's photo by OSU email (src/data/facultyPhotos.json, `npm run build:faculty-photos`):
// their public Fisher profile headshot first, else their OPIC photo (opic.osu.edu, Ohio State's self-service avatar
// service, which the person uploads themselves). null = no photo; show initials.

const FISHER = (photos as { fisher: Record<string, string> }).fisher;
const OPIC = new Set((photos as { opic: string[] }).opic);

export const usernameOf = (email: string | null | undefined): string | null =>
  email?.toLowerCase().match(/^([a-z-]+\.[0-9]+)@(buckeyemail\.)?osu\.edu$/)?.[1] ?? null;

export function facultyPhotoUrl(email: string | null | undefined): string | null {
  const u = usernameOf(email);
  if (!u) return null;
  return FISHER[u] ?? (OPIC.has(u) ? `https://opic.osu.edu/${u}?aspect=p&width=150` : null);
}
