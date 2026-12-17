// Multi-turn chat tests for major/minor/special-program changes: each conversation is sent turn by turn to the real
// advising chat, each reply's programChange goes through the app's own filter and resolver (src/lib/programChange.ts),
// and the student's programs are checked after every turn.
//
//   npx vite-node scripts/test-program-change.ts [base-url] [runs-per-scenario]
//
// Defaults: production (https://buck-ai-team-3.vercel.app), 3 runs. Each turn is a real Claude call.
import { CurriculumLibrary, Curriculum, auditDegree, curriculumFor, describeAudit, describeProgramsMentioned, findProgram, loadCurriculum, majorLabel, minorBlockReason } from '../src/lib/requirements';
import { ProgramState, minorAddedIn, programChangeFor, resolveProgramChange } from '../src/lib/programChange';

const BASE = process.argv[2] || 'https://buck-ai-team-3.vercel.app';
const RUNS = Number(process.argv[3] || 3);
const ROADMAP_REQUEST = /\b(plan|roadmap|schedule)\b/i; // the app's keyword backup when the AI doesn't say

interface Expect {
  specs?: string[]; // exact specialization names
  minor?: string; // '' = none; otherwise the start of the minor's name
  specials?: string[];
}
interface Turn {
  say: string;
  expect: Expect;
}
interface Scenario {
  name: string;
  degree?: string;
  start: { specs: string[]; minor?: string; specials?: string[] };
  turns: Turn[];
}

const S: Scenario[] = [
  {
    name: 'switch, then unrelated requests',
    start: { specs: ['Accounting'] },
    turns: [
      { say: 'Switch my specialization from Accounting to Finance', expect: { specs: ['Finance'], minor: '' } },
      { say: 'Now make my spring semester lighter', expect: { specs: ['Finance'], minor: '' } },
      { say: 'What classes do I still need to graduate?', expect: { specs: ['Finance'], minor: '' } },
    ],
  },
  {
    name: 'switch, add minor, more requests',
    start: { specs: ['Accounting'] },
    turns: [
      { say: 'I want to switch to Finance', expect: { specs: ['Finance'] } },
      { say: 'Can you also add the Entrepreneurship minor?', expect: { specs: ['Finance'], minor: 'Entrepreneurship' } },
      { say: 'Make my spring lighter please', expect: { specs: ['Finance'], minor: 'Entrepreneurship' } },
      { say: 'Which clubs should I join?', expect: { specs: ['Finance'], minor: 'Entrepreneurship' } },
    ],
  },
  {
    name: 'minor kept when major switches',
    start: { specs: ['Accounting'], minor: 'Entrepreneurship Minor' },
    turns: [
      { say: 'Switch my specialization to Marketing', expect: { specs: ['Marketing'], minor: 'Entrepreneurship' } },
      { say: 'How many credits do I have left?', expect: { specs: ['Marketing'], minor: 'Entrepreneurship' } },
    ],
  },
  {
    name: 'second specialization keeps honors',
    start: { specs: ['Finance'], specials: ['Finance Honors Program'] },
    turns: [
      { say: 'Add Real Estate as a second specialization', expect: { specs: ['Finance', 'Real Estate'], specials: ['Finance Honors Program'] } },
      { say: 'Now add the Spanish minor', expect: { specs: ['Finance', 'Real Estate'], minor: 'Spanish Minor', specials: ['Finance Honors Program'] } },
      { say: 'Rebalance my plan so no term is over 16 credits', expect: { specs: ['Finance', 'Real Estate'], minor: 'Spanish Minor', specials: ['Finance Honors Program'] } },
    ],
  },
  {
    name: 'minor add, swap, drop',
    start: { specs: ['Marketing'] },
    turns: [
      { say: 'Pick up the Statistics minor for me', expect: { specs: ['Marketing'], minor: 'Statistics' } },
      { say: 'Actually swap that minor for Psychology', expect: { specs: ['Marketing'], minor: 'Psychology' } },
      { say: 'Drop my minor, I want to focus on my major', expect: { specs: ['Marketing'], minor: '' } },
      { say: "What's the GPA requirement for Finance?", expect: { specs: ['Marketing'], minor: '' } },
    ],
  },
  {
    name: 'only pursue + minor + plan',
    start: { specs: ['Accounting', 'Finance'] },
    turns: [
      { say: 'Drop Accounting and Finance and only pursue Tech Innovation', expect: { specs: ['Tech Innovation'] } },
      { say: 'Add the Computer Science minor', expect: { specs: ['Tech Innovation'], minor: 'Computer Science' } },
      { say: 'Build me a 4-year plan', expect: { specs: ['Tech Innovation'], minor: 'Computer Science' } },
    ],
  },
  {
    name: 'exploring, then confirm',
    start: { specs: ['Finance'] },
    turns: [
      { say: 'What if I switched to Marketing instead?', expect: { specs: ['Finance'] } },
      { say: 'Ok, do it', expect: { specs: ['Marketing'] } },
      { say: 'Thanks! Can you make my fall lighter?', expect: { specs: ['Marketing'] } },
    ],
  },
  {
    name: 'minor added from a plan request',
    start: { specs: ['Finance'] },
    turns: [
      { say: 'Add the Spanish minor to my 4-year plan', expect: { specs: ['Finance'], minor: 'Spanish Minor' } },
      { say: 'Make my next fall heavier so spring is lighter', expect: { specs: ['Finance'], minor: 'Spanish Minor' } },
    ],
  },
  {
    name: 'Economics minor vs Economics specialization',
    start: { specs: ['Finance'] },
    turns: [
      { say: 'Add the Economics minor', expect: { specs: ['Finance'], minor: 'Economics Minor' } },
      { say: 'What do I still need for it?', expect: { specs: ['Finance'], minor: 'Economics Minor' } },
    ],
  },
  {
    name: 'special program join then major switch',
    start: { specs: ['Finance'], minor: 'Spanish Minor', specials: ['Finance Honors Program'] },
    turns: [
      { say: 'Join the Honors Leadership Program too', expect: { specs: ['Finance'], minor: 'Spanish Minor', specials: ['Finance Honors Program', 'Honors Leadership Program'] } },
      { say: 'Switch my specialization to Accounting', expect: { specs: ['Accounting'], minor: 'Spanish Minor' } },
      { say: 'Am I on track to graduate on time?', expect: { specs: ['Accounting'], minor: 'Spanish Minor' } },
    ],
  },
  {
    name: 'leave honors',
    start: { specs: ['Finance'], specials: ['Finance Honors Program'] },
    turns: [
      { say: 'Take me out of the Finance Honors Program', expect: { specs: ['Finance'], specials: [] } },
      { say: 'Build my plan again', expect: { specs: ['Finance'], specials: [] } },
    ],
  },
  {
    name: 'small talk after a switch',
    start: { specs: ['Accounting'] },
    turns: [
      { say: 'Please change my specialization to Finance', expect: { specs: ['Finance'] } },
      { say: 'thanks!', expect: { specs: ['Finance'] } },
      { say: "who's my advisor?", expect: { specs: ['Finance'] } },
      { say: 'Can I take BUSFIN 3220 next spring?', expect: { specs: ['Finance'] } },
      { say: 'ok make spring lighter', expect: { specs: ['Finance'] } },
    ],
  },
  {
    name: 'add a second specialization in passing',
    start: { specs: ['Finance'], minor: 'Spanish Minor' },
    turns: [
      { say: 'Also add Marketing as a specialization', expect: { specs: ['Finance', 'Marketing'], minor: 'Spanish Minor' } },
      { say: "I'd rather just do Marketing than Finance", expect: { specs: ['Marketing'], minor: 'Spanish Minor' } },
      { say: 'Make Economics my specialization', expect: { specs: ['Economics'], minor: 'Spanish Minor' } },
    ],
  },
  {
    name: 'replace one honors program with another',
    start: { specs: ['Accounting'], specials: ['Accounting Honors Program'] },
    turns: [
      { say: 'Replace Accounting Honors with the Honors Cohort Program', expect: { specs: ['Accounting'], specials: ['Honors Cohort Program'] } },
      { say: 'Add the Real Estate minor too', expect: { specs: ['Accounting'], minor: 'Real Estate Minor', specials: ['Honors Cohort Program'] } },
    ],
  },
  {
    name: 'blocked minor leaves profile alone',
    start: { specs: ['Real Estate'], minor: 'Spanish Minor' },
    turns: [
      { say: 'Swap my Spanish minor for the Real Estate minor', expect: { specs: ['Real Estate'] } },
      { say: 'Ok what classes do I need next fall?', expect: { specs: ['Real Estate'] } },
    ],
  },
  {
    name: 'typo and casual wording',
    start: { specs: ['Accounting'] },
    turns: [
      { say: 'can u switch me to finanace pls', expect: { specs: ['Finance'] } },
      { say: 'and add entrepreneurship as my minor', expect: { specs: ['Finance'], minor: 'Entrepreneurship' } },
      { say: 'cool now build my plan w/ no summers', expect: { specs: ['Finance'], minor: 'Entrepreneurship' } },
    ],
  },
  {
    name: 'ASC double major and minor',
    degree: 'asc-ba',
    start: { specs: ['Psychology'] },
    turns: [
      { say: 'Add Economics as a second major', expect: { specs: ['Psychology', 'Economics'] } },
      { say: 'Add the Spanish minor', expect: { specs: ['Psychology', 'Economics'], minor: 'Spanish Minor' } },
      { say: 'Drop the Economics major', expect: { specs: ['Psychology'], minor: 'Spanish Minor' } },
      { say: 'What GE courses do I still need?', expect: { specs: ['Psychology'], minor: 'Spanish Minor' } },
    ],
  },
  {
    name: 'ASC major switch then plan',
    degree: 'asc-ba',
    start: { specs: ['Sociology'] },
    turns: [
      { say: 'Switch my major to Political Science', expect: { specs: ['Political Science'] } },
      { say: 'Rebuild my plan with no summer classes', expect: { specs: ['Political Science'] } },
    ],
  },
  {
    name: 'Engineering track switch and minor',
    degree: 'eng-ece',
    start: { specs: ['Electrical Engineering'] },
    turns: [
      { say: 'Switch me to Computer Engineering', expect: { specs: ['Computer Engineering'] } },
      { say: 'Add the Business Analytics minor', expect: { specs: ['Computer Engineering'], minor: 'Business Analytics' } },
      { say: 'Make my next term lighter', expect: { specs: ['Computer Engineering'], minor: 'Business Analytics' } },
    ],
  },
];

const byName = (list: { id: string; name: string }[], names: string[]) =>
  names.map((n) => {
    const p = list.find((x) => x.name === n);
    if (!p) throw new Error(`No program named ${n}`);
    return p.id;
  });

async function runScenario(library: CurriculumLibrary, s: Scenario, run: number) {
  const cur: Curriculum = curriculumFor(library, s.degree, { entryTerm: 'autumn-2025' });
  const state: ProgramState = {
    specIds: byName(cur.specializations, s.start.specs),
    minor: s.start.minor ?? '',
    specialIds: byName(cur.availableSpecialPrograms, s.start.specials ?? []),
  };
  const history: { role: string; text: string }[] = [
    { role: 'assistant', text: `Hi Test! I see you're in ${majorLabel(cur, state.specIds)}${state.minor ? ` with the ${state.minor}` : ''}. How can I help?` },
  ];
  const log: string[] = [];
  let failures = 0;
  let saves = 0; // stale fields the filter dropped
  let fallbacks = 0;
  for (const [i, t] of s.turns.entries()) {
    const profile = {
      name: 'Test Student', rank: 'Sophomore', college: cur.degree.college, earnedCredits: 45, totalRequiredCredits: 121, gpa: 3.4,
      advisorName: 'Lindsay McGory', major: majorLabel(cur, state.specIds), minor: state.minor,
      specializationIds: state.specIds, specialProgramIds: state.specialIds, entryTerm: 'autumn-2025',
    };
    const audit = auditDegree(cur, state.specIds, [], 45, state.minor);
    const body = {
      message: t.say,
      history,
      studentProfile: profile,
      roadmap: [],
      requirementsSummary: [describeAudit(audit), describeProgramsMentioned(cur, t.say, [])].filter(Boolean).join('\n\nPrograms or options the question asks about:\n'),
      programOptions: {
        degree: cur.degree.name,
        current: {
          specializations: state.specIds.map((id) => cur.specializations.find((p) => p.id === id)?.name),
          minor: state.minor || null,
          specialPrograms: state.specialIds.map((id) => cur.availableSpecialPrograms.find((p) => p.id === id)?.name),
        },
        specializations: cur.specializations.map((p) => p.name),
        specialPrograms: cur.availableSpecialPrograms.map((p) => p.name),
        minors: cur.minors.filter((p) => !minorBlockReason(p, cur.degree, state.specIds)).map((p) => p.name),
        closedMinors: cur.minors.map((p) => ({ p, why: minorBlockReason(p, cur.degree, state.specIds) })).filter((m) => m.why).map((m) => `${m.p.name} (${m.why})`),
      },
    };
    let data: any = {};
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(`${BASE}/api/advising-chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      data = await res.json().catch(() => ({}));
      if (res.ok && data.answer) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (/couldn't reach the advising service/i.test(data.answer ?? '') || !data.answer) fallbacks++;
    const wantsRoadmap = typeof data.roadmapRequest?.build === 'boolean' ? data.roadmapRequest.build : ROADMAP_REQUEST.test(t.say);
    const lastReply = [...history].reverse().find((m) => m.role === 'assistant')?.text ?? '';
    const filtered = programChangeFor(cur, t.say, lastReply, data.programChange, state) ?? (wantsRoadmap ? minorAddedIn(cur, state.minor, t.say) : null);
    const raw = data.programChange ? JSON.stringify(data.programChange) : 'null';
    if (data.programChange && JSON.stringify(filtered ?? {}) !== JSON.stringify(Object.fromEntries(Object.entries(data.programChange).filter(([, v]) => v !== null && v !== undefined)))) saves++;
    history.push({ role: 'user', text: t.say });
    history.push({ role: 'assistant', text: data.answer ?? '' });
    let outcome = 'no change';
    if (filtered) {
      const r = resolveProgramChange(cur, state, filtered);
      if (r.ok) {
        Object.assign(state, { specIds: r.specIds, minor: r.minor, specialIds: r.specialIds });
        outcome = 'applied';
        history.push({ role: 'assistant', text: `Done. Your BuckAI profile now lists **${majorLabel(cur, state.specIds)}**${state.minor ? ` with the **${state.minor}**` : ''}.` });
      } else outcome = `not applied (${r.reason}${r.names ? `: ${r.names.join(', ')}` : ''}${r.why ? `: ${r.why}` : ''})`;
    }
    // Check the student's programs after this turn
    const specNames = state.specIds.map((id) => cur.specializations.find((p) => p.id === id)?.name ?? id).sort();
    const specialNames = state.specialIds.map((id) => cur.availableSpecialPrograms.find((p) => p.id === id)?.name ?? id).sort();
    const problems: string[] = [];
    if (t.expect.specs && JSON.stringify(specNames) !== JSON.stringify([...t.expect.specs].sort())) problems.push(`specs ${specNames.join('+')} (want ${t.expect.specs.join('+')})`);
    if (t.expect.minor !== undefined && (t.expect.minor === '' ? state.minor !== '' : !state.minor.startsWith(t.expect.minor)))
      problems.push(`minor "${state.minor}" (want "${t.expect.minor}")`);
    if (t.expect.specials && JSON.stringify(specialNames) !== JSON.stringify([...t.expect.specials].sort())) problems.push(`specials ${specialNames.join('+') || 'none'} (want ${t.expect.specials.join('+') || 'none'})`);
    if (problems.length) failures++;
    log.push(
      `  ${problems.length ? 'FAIL' : 'ok  '} ${i + 1}. "${t.say}" → AI: ${raw}${filtered && JSON.stringify(filtered) !== raw ? ` → kept ${JSON.stringify(filtered)}` : ''} → ${outcome}${problems.length ? `\n         ${problems.join('; ')}\n         reply: ${(data.answer ?? '').replace(/\s+/g, ' ').slice(0, 220)}` : ''}`,
    );
  }
  return { name: `${s.name} #${run}`, failures, saves, fallbacks, turns: s.turns.length, log };
}

const library = await loadCurriculum();
const jobs = S.flatMap((s) => Array.from({ length: RUNS }, (_, r) => () => runScenario(library, s, r + 1)));
const results: Awaited<ReturnType<typeof runScenario>>[] = [];
const CONCURRENCY = 8;
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      results.push(await job());
    }
  }),
);
results.sort((a, b) => a.name.localeCompare(b.name));
for (const r of results) console.log(`${r.failures ? 'FAIL' : 'PASS'} ${r.name}\n${r.log.join('\n')}`);
const turns = results.reduce((n, r) => n + r.turns, 0);
const failedTurns = results.reduce((n, r) => n + r.failures, 0);
console.log(
  `\n${results.length} conversations, ${turns} turns against ${BASE}: ${failedTurns} failed turns, ${results.filter((r) => r.failures).length} failed conversations, ` +
    `${results.reduce((n, r) => n + r.saves, 0)} stale fields dropped by the filter, ${results.reduce((n, r) => n + r.fallbacks, 0)} fallback replies`,
);
process.exit(failedTurns ? 1 : 0);
