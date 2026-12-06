import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { StudentOrg, StudentOrgData, searchOrgs } from '../lib/studentOrgs';
import { Logo, loadOrgs } from './StudentOrgsView';

const MAX_CARDS = 3;

// "Formula Buckeyes at The Ohio State University" -> "formula buckeyes", the way a reply names it
const shortName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s*\((osu|the ohio state university)\)\s*$/, '')
    .replace(/\s+(at|of)\s+(the\s+)?ohio state( university)?\s*$/, '')
    .replace(/^(the\s+)?ohio state\s+/, '')
    .trim();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The clubs a chat reply recommends, in the order it names them; if it names none it knows, the best matches for the topic
export function orgsForReply(orgs: StudentOrg[], reply: string, topic: string): StudentOrg[] {
  const text = reply.toLowerCase();
  const named: { o: StudentOrg; at: number }[] = [];
  for (const o of orgs) {
    const short = shortName(o.name);
    // "The Baja SAE Team" is also just "Baja SAE" (but "Business Club" is not just "business")
    const bare = short.replace(/^the\s+/, '').replace(/\s+(team|club)$/, '');
    const names = [o.name.toLowerCase(), short, ...(bare.includes(' ') ? [bare] : [])];
    for (const n of new Set(names)) {
      if (n.length < 5) continue;
      const re = new RegExp(`(^|[^a-z0-9])${escapeRe(n)}($|[^a-z0-9])`, 'g');
      let m: RegExpExecArray | null;
      let at = -1;
      // A club's name is capitalized in the reply; "a business student" doesn't name an org
      while ((m = re.exec(text)) && at < 0) {
        const start = m.index + m[1].length;
        if (/[A-Z0-9]/.test(reply[start])) at = start;
      }
      if (at >= 0) {
        named.push({ o, at });
        break;
      }
    }
  }
  if (named.length > 0) {
    // A longer name wins over one hiding inside it ("Buckeye Racing" inside "Buckeye Racing Club")
    const kept = named.filter((a) => !named.some((b) => b !== a && b.o.name.length > a.o.name.length && shortName(b.o.name).includes(shortName(a.o.name))));
    return kept.sort((a, b) => a.at - b.at).map((x) => x.o).slice(0, MAX_CARDS);
  }
  return topic ? searchOrgs(orgs, topic).slice(0, MAX_CARDS) : [];
}

const summarize = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  const sentence = one.match(/^.+?[.!?](\s|$)/)?.[0].trim() ?? one;
  return sentence.length > n ? `${sentence.slice(0, n - 1).trimEnd()}…` : sentence;
};

const bulletsFor = (o: StudentOrg): string[] =>
  [
    summarize(o.purpose || o.description, 140),
    o.meeting && `Meets ${summarize(o.meeting, 70).replace(/^meets\s+/i, '')}`,
    o.membershipType &&
      `${o.membershipType}${o.dues === false ? ' · no dues' : o.dues === true ? ' · dues' : ''}`,
    o.howToJoin && `Join: ${summarize(o.howToJoin, 90)}`,
    o.email && `Contact: ${o.email}`,
  ].filter((b): b is string => !!b);

const OrgCard: React.FC<{ org: StudentOrg; onOpen: (org: StudentOrg) => void }> = ({ org, onOpen }) => (
  <button
    type="button"
    onClick={() => onOpen(org)}
    className="group w-full text-left flex gap-3 bg-white border border-gray-200 hover:border-[#ba0c2f] rounded-lg p-3 shadow-xs transition-colors"
  >
    <Logo org={org} />
    <div className="min-w-0 flex-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold text-gray-900 leading-snug">{org.name}</div>
          <div className="text-[11px] text-gray-500">{[org.category, org.audience].filter(Boolean).join(' · ')}</div>
        </div>
        <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-[#ba0c2f] shrink-0 mt-0.5" />
      </div>
      <ul className="mt-1.5 space-y-0.5 list-disc pl-4 marker:text-[#ba0c2f] text-xs text-gray-700 leading-relaxed">
        {bulletsFor(org).map((b) => (
          <li key={b} className="break-words">
            {b}
          </li>
        ))}
      </ul>
    </div>
  </button>
);

// Cards for the clubs a chat reply recommends: logo on the left, the key facts as bullets
export const ChatOrgCards: React.FC<{ reply: string; topic: string; onOpen: (org: StudentOrg) => void }> = ({ reply, topic, onOpen }) => {
  const [data, setData] = useState<StudentOrgData | null>(null);
  useEffect(() => {
    let live = true;
    loadOrgs()
      .then((d) => live && setData(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const picks = useMemo(() => (data ? orgsForReply(data.orgs, reply, topic) : []), [data, reply, topic]);
  if (picks.length === 0) return null;
  return (
    <div className="w-full max-w-[85%] sm:max-w-xl mt-2 space-y-2" aria-label="Recommended student organizations">
      {picks.map((o) => (
        <OrgCard key={o.id} org={o} onOpen={onOpen} />
      ))}
    </div>
  );
};
