// "This Week at Ohio State" tab: a short weekly newsletter of campus events, built by GET /api/newsletter
// from Ohio State's Student Life calendar and Athletics schedule (see src/lib/newsletter.ts).

import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CalendarDays, MapPin, Repeat, RefreshCw, Trophy } from 'lucide-react';
import {
  ATHLETICS_CALENDAR,
  CATEGORY_LABEL,
  MASTHEAD_IMAGE,
  PHOTO_CREDITS,
  STUDENT_LIFE_CALENDAR,
  formatWhen,
  type NewsEvent,
  type NewsletterIssue,
} from '../lib/newsletter';

const CHIP: Record<NewsEvent['category'], string> = {
  arts: 'bg-violet-50 text-violet-700',
  career: 'bg-sky-50 text-sky-700',
  civic: 'bg-amber-50 text-amber-800',
  wellness: 'bg-emerald-50 text-emerald-700',
  social: 'bg-rose-50 text-rose-700',
  athletics: 'bg-[#ba0c2f]/10 text-[#ba0c2f]',
};

const SectionTitle: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => (
  <h4 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
    {icon}
    {children}
  </h4>
);

const PickCard: React.FC<{ e: NewsEvent }> = ({ e }) => (
  <a
    href={e.url}
    target="_blank"
    rel="noreferrer"
    className="group flex flex-col bg-white rounded-2xl border border-neutral-200/90 overflow-hidden shadow-2xs hover:border-[#ba0c2f]/40 hover:shadow-sm transition"
  >
    <div className="relative h-28 overflow-hidden bg-neutral-200">
      <img src={e.image} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500" />
      <span className={`absolute top-2 left-2 text-[10px] font-semibold px-2 py-0.5 rounded-full ${CHIP[e.category]}`}>
        {CATEGORY_LABEL[e.category]}
      </span>
    </div>
    <div className="p-3.5 flex-1 flex flex-col gap-1">
      <p className="text-[11px] font-semibold text-[#ba0c2f]">{formatWhen(e)}</p>
      <p className="text-sm font-bold text-neutral-900 leading-snug group-hover:text-[#ba0c2f]">{e.title}</p>
      {e.summary && <p className="text-xs text-neutral-600 leading-relaxed line-clamp-2">{e.summary}</p>}
      {e.location && (
        <p className="mt-auto pt-1 flex items-center gap-1 text-[11px] text-neutral-500">
          <MapPin className="w-3 h-3 shrink-0" />
          <span className="truncate">{e.location}</span>
        </p>
      )}
    </div>
  </a>
);

export const CampusNewsletterView: React.FC = () => {
  const [issue, setIssue] = useState<NewsletterIssue | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError('');
    fetch('/api/newsletter')
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body?.error || 'Couldn’t load this week’s newsletter.');
        return body as NewsletterIssue;
      })
      .then((d) => !cancelled && setIssue(d))
      .catch((err) => !cancelled && setError(err.message || 'Couldn’t load this week’s newsletter.'));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const empty = issue && issue.picks.length + issue.games.length + issue.allWeek.length + issue.more.length === 0;

  return (
    <div className="flex-1 overflow-y-auto bg-[#fcfcfb]">
      <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Masthead */}
        <header className="relative rounded-2xl overflow-hidden h-40 sm:h-44 bg-[#7a0019]">
          <img src={MASTHEAD_IMAGE} alt="" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#3b000c]/90 via-[#ba0c2f]/45 to-transparent" />
          <div className="absolute bottom-0 left-0 right-0 p-5 text-white">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/80">BuckAI Weekly</p>
            <h3 className="text-2xl sm:text-3xl font-extrabold leading-tight">This Week at Ohio State</h3>
            <p className="text-sm text-white/90">{issue ? issue.weekLabel : 'Loading this week’s events…'}</p>
          </div>
        </header>

        {error && (
          <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50 text-sm text-amber-900 flex flex-wrap items-center gap-3">
            <span className="flex-1">{error} You can still browse the full calendars:</span>
            <a href={STUDENT_LIFE_CALENDAR} target="_blank" rel="noreferrer" className="underline font-semibold">Student Life</a>
            <a href={ATHLETICS_CALENDAR} target="_blank" rel="noreferrer" className="underline font-semibold">Athletics</a>
            <button onClick={() => setAttempt((n) => n + 1)} className="inline-flex items-center gap-1 font-semibold text-[#ba0c2f]">
              <RefreshCw className="w-3.5 h-3.5" /> Try again
            </button>
          </div>
        )}

        {!issue && !error && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-56 rounded-2xl bg-neutral-100 animate-pulse" />
            ))}
          </div>
        )}

        {issue && issue.unavailable.length > 0 && !empty && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
            Couldn’t reach {issue.unavailable.join(' or ')} this time, so this issue may be missing a few events.
          </p>
        )}

        {empty && !error && (
          <div className="p-5 rounded-2xl border border-neutral-200 bg-white text-sm text-neutral-600">
            Nothing is posted for the rest of this week yet. Check the{' '}
            <a href={STUDENT_LIFE_CALENDAR} target="_blank" rel="noreferrer" className="underline text-[#ba0c2f]">Student Life calendar</a>.
          </div>
        )}

        {issue && issue.picks.length > 0 && (
          <section className="space-y-3">
            <SectionTitle icon={<CalendarDays className="w-3.5 h-3.5" />}>Top picks</SectionTitle>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {issue.picks.map((e) => (
                <PickCard key={e.id} e={e} />
              ))}
            </div>
          </section>
        )}

        {issue && issue.games.length > 0 && (
          <section className="space-y-3">
            <SectionTitle icon={<Trophy className="w-3.5 h-3.5" />}>Game day: Buckeyes at home</SectionTitle>
            <div className="grid sm:grid-cols-[180px_1fr] bg-white rounded-2xl border border-neutral-200/90 overflow-hidden shadow-2xs">
              <img src={issue.games[0].image} alt="" loading="lazy" className="hidden sm:block w-full h-full object-cover" />
              <ul className="divide-y divide-neutral-100">
                {issue.games.map((g) => (
                  <li key={g.id}>
                    <a href={g.url} target="_blank" rel="noreferrer" className="group flex items-center gap-3 px-4 py-2.5 hover:bg-neutral-50">
                      <span className="w-28 shrink-0 text-[11px] font-semibold text-[#ba0c2f]">{formatWhen(g)}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-neutral-900 truncate group-hover:text-[#ba0c2f]">{g.title}</span>
                        <span className="block text-[11px] text-neutral-500 truncate">
                          {g.location}
                          {g.summary ? ` · ${g.summary}` : ''}
                        </span>
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-neutral-400 group-hover:text-[#ba0c2f]" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {issue && (issue.allWeek.length > 0 || issue.more.length > 0) && (
          <div className="grid md:grid-cols-2 gap-6">
            {issue.allWeek.length > 0 && (
              <section className="space-y-3">
                <SectionTitle icon={<Repeat className="w-3.5 h-3.5" />}>All week long</SectionTitle>
                <ul className="bg-white rounded-2xl border border-neutral-200/90 divide-y divide-neutral-100 shadow-2xs">
                  {issue.allWeek.map((r) => (
                    <li key={r.title}>
                      <a href={r.url} target="_blank" rel="noreferrer" className="group block px-4 py-2.5 hover:bg-neutral-50">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-semibold text-neutral-900 group-hover:text-[#ba0c2f]">{r.title}</span>
                          <span className="shrink-0 text-[11px] font-semibold text-neutral-500">{r.days}</span>
                        </span>
                        <span className="block text-[11px] text-neutral-500 truncate">{r.location}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {issue.more.length > 0 && (
              <section className="space-y-3">
                <SectionTitle icon={<CalendarDays className="w-3.5 h-3.5" />}>Also this week</SectionTitle>
                <ul className="bg-white rounded-2xl border border-neutral-200/90 divide-y divide-neutral-100 shadow-2xs">
                  {issue.more.map((e) => (
                    <li key={e.id}>
                      <a href={e.url} target="_blank" rel="noreferrer" className="group flex gap-3 px-4 py-2.5 hover:bg-neutral-50">
                        <span className="w-24 shrink-0 text-[11px] font-semibold text-[#ba0c2f] pt-0.5">{formatWhen(e)}</span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-neutral-900 leading-snug group-hover:text-[#ba0c2f]">{e.title}</span>
                          <span className="block text-[11px] text-neutral-500 truncate">{e.location}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {issue && (
          <footer className="pt-2 border-t border-neutral-200 text-[11px] text-neutral-500 space-y-1.5">
            <p>
              A new issue every Monday, refreshed through the week. Events come from Ohio State’s{' '}
              <a href={STUDENT_LIFE_CALENDAR} target="_blank" rel="noreferrer" className="underline hover:text-[#ba0c2f]">Student Life calendar</a> and{' '}
              <a href={ATHLETICS_CALENDAR} target="_blank" rel="noreferrer" className="underline hover:text-[#ba0c2f]">Athletics schedule</a>; times are Eastern.
              Check the event page before you go.
            </p>
            <details>
              <summary className="cursor-pointer hover:text-neutral-700">Photo credits</summary>
              <p className="mt-1 leading-relaxed">
                Campus photos from Wikimedia Commons:{' '}
                {PHOTO_CREDITS.map((c, i) => (
                  <React.Fragment key={c.place}>
                    {i > 0 && '; '}
                    <a href={c.url} target="_blank" rel="noreferrer" className="underline hover:text-[#ba0c2f]">{c.place}</a> by {c.author} ({c.license})
                  </React.Fragment>
                ))}
                .
              </p>
            </details>
          </footer>
        )}
      </div>
    </div>
  );
};
