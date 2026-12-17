// Offline checks of the programChange filter with fixed AI replies (stale echoes, typos, plan edits), using the real
// curriculum and no AI calls: npx vite-node scripts/test-program-change-offline.ts
import { loadCurriculum, curriculumFor } from '../src/lib/requirements';
import { programChangeFor } from '../src/lib/programChange';
const lib = await loadCurriculum(); const c = curriculumFor(lib, undefined, { entryTerm: 'autumn-2025' });
const id = (n: string) => [...c.specializations, ...c.availableSpecialPrograms].find((p) => p.name === n)!.id;
const cur = { specIds: [id('Finance')], minor: 'Spanish Minor', specialIds: [id('Finance Honors Program')] };
const stale = { specializations: ['Accounting'], minor: '', specialPrograms: [] };
const cases: [string, string, any, any][] = [
  ['can u switch me to finanace pls', '', { specializations: ['Finance'] }, { specializations: ['Finance'] }],
  ['make my spring lighter', '', stale, null],
  ['what classes do I still need?', '', stale, null],
  ['add the Entrepreneurship minor', '', { ...stale, minor: 'Entrepreneurship Minor' }, { minor: 'Entrepreneurship Minor' }],
  ['swap my minor for Psychology', '', { ...stale, minor: 'Psychology Minor' }, { minor: 'Psychology Minor' }],
  ['thanks!', '', stale, null],
  ['yes please', 'Want me to switch you from Finance to Marketing?', { specializations: ['Marketing'], minor: '', specialPrograms: [] }, { specializations: ['Marketing'] }],
  ['join Honors Leadership too', '', { specialPrograms: ['Honors Leadership Program'] }, { specialPrograms: ['Finance Honors Program', 'Honors Leadership Program'] }],
  ['leave Finance Honors', '', { specialPrograms: [] }, { specialPrograms: [] }],
  ['also add Marketing as a second specialization', '', { specializations: ['Marketing'] }, { specializations: ['Finance', 'Marketing'] }],
  ['Make Economics my specialization', '', { specializations: ['Economics'] }, { specializations: ['Economics'] }],
  ['change my schedule so fall is lighter', '', stale, null],
  ['drop my minor', '', { minor: '' }, { minor: '' }],
  ['drop BUSFIN 3220 from my spring plan', '', stale, null],
  ['switch BUSFIN 4210 to next fall', '', { specializations: ['Accounting'] }, null], ['switch me to acounting', '', { specializations: ['Accounting'] }, { specializations: ['Accounting'] }], ['change to marketng', '', { specializations: ['Marketing'] }, { specializations: ['Marketing'] }],
];
let bad = 0;
for (const [t, l, req, want] of cases) {
  const got = programChangeFor(c, t, l, req, cur);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', JSON.stringify(t), '→', JSON.stringify(got), ok ? '' : `(want ${JSON.stringify(want)})`);
}
console.log(bad, "failed");
process.exit(bad ? 1 : 0);
