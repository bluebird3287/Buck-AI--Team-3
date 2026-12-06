// When a plan still has Autumn/Spring terms over Ohio State's 18-credit cap and the student chose a summer term,
// move classes into that summer. Classes offered last summer go first, then GE/elective classes, then the rest;
// every move must pass `validate` (prerequisites, standing, season), so nothing lands before what it needs.
// The AI planner tends to leave summers empty, so this runs after it, on the finished plan.
import { Course, Semester } from '../data/sampleData';
import { normalizeSemesters, parseTerm, termKey } from './studentProfile';

export const TERM_CAP = 18;
const SUMMER_CAP = 12; // a full summer load; summers are shorter, so keep them lighter than a regular term

export interface SummerSpillOptions {
  summerIds: string[]; // the summer terms the student chose
  summerMaxCourses?: number | null;
  onlineOnly?: boolean;
  isOnlineInSummer?: (code: string) => boolean;
  // Is this plan still in order after moving `code`? (the app checks prerequisites, standing and seasons)
  validate?: (plan: Semester[]) => boolean;
}

export interface SpillMove {
  code: string;
  from: string;
  to: string;
}

const FLEXIBLE: Course['type'][] = ['GE Foundation', 'GE Theme', 'General', 'Elective'];
const isFlexible = (c: Course) => c.code === 'ELECTIVE' || FLEXIBLE.includes(c.type);

const keyOf = (id: string) => {
  const t = parseTerm({ id });
  return t ? termKey(t.season, t.year) : 0;
};

export function spillIntoSummer(plan: Semester[], opts: SummerSpillOptions): { plan: Semester[]; moved: SpillMove[] } {
  const summerIds = opts.summerIds.filter((id) => {
    const s = plan.find((x) => x.id === id);
    return !s || s.status === 'planned';
  });
  if (!summerIds.length) return { plan, moved: [] };

  // Working copy, with an empty semester for each chosen summer the planner left out
  const sems = plan.map((s) => ({ ...s, courses: [...s.courses] }));
  for (const id of summerIds)
    if (!sems.some((s) => s.id === id)) {
      const t = parseTerm({ id })!;
      sems.push({ id, name: `${t.season} ${t.year}`, status: 'planned', courses: [], totalCredits: 0, workloadRating: 'Light' });
    }
  const credits = (s: Semester) => s.courses.reduce((n, c) => n + (Number(c.credits) || 0), 0);
  const summers = sems.filter((s) => summerIds.includes(s.id));
  const fits = (sum: Semester, c: Course) =>
    credits(sum) + c.credits <= SUMMER_CAP &&
    (opts.summerMaxCourses == null || sum.courses.length < opts.summerMaxCourses) &&
    (!opts.onlineOnly || c.code === 'ELECTIVE' || !!opts.isOnlineInSummer?.(c.code));

  const moved: SpillMove[] = [];
  const over = sems
    .filter((s) => s.status === 'planned' && !s.id.startsWith('summer-') && credits(s) > TERM_CAP)
    .sort((a, b) => keyOf(a.id) - keyOf(b.id));
  for (const term of over) {
    // Nearest summer first: a class moved a term or two keeps its place in the sequence
    const near = [...summers].sort((a, b) => Math.abs(keyOf(a.id) - keyOf(term.id)) - Math.abs(keyOf(b.id) - keyOf(term.id)));
    const tried = new Set<Course>();
    while (credits(term) > TERM_CAP) {
      const excess = credits(term) - TERM_CAP;
      const rank = (c: Course) => (opts.isOnlineInSummer?.(c.code) ? 0 : isFlexible(c) ? 1 : 2);
      // Within a rank, the smallest class that clears the excess, else the biggest
      const options = term.courses
        .filter((c) => !tried.has(c))
        .map((c) => ({ c, to: near.find((s) => fits(s, c)) }))
        .filter((o): o is { c: Course; to: Semester } => !!o.to)
        .sort(
          (a, b) =>
            rank(a.c) - rank(b.c) ||
            Number(b.c.credits >= excess) - Number(a.c.credits >= excess) ||
            (a.c.credits >= excess ? a.c.credits - b.c.credits : b.c.credits - a.c.credits),
        );
      if (!options.length) break;
      const { c, to } = options[0];
      tried.add(c);
      term.courses.splice(term.courses.indexOf(c), 1);
      to.courses.push(c);
      if (opts.validate && !opts.validate(normalizeSemesters(sems.map((s) => ({ ...s, courses: [...s.courses] }))))) {
        to.courses.pop();
        term.courses.push(c);
        continue;
      }
      moved.push({ code: c.code, from: term.name, to: to.name });
    }
  }
  if (!moved.length) return { plan, moved };
  return { plan: normalizeSemesters(sems.filter((s) => s.courses.length || !summerIds.includes(s.id) || plan.some((p) => p.id === s.id))), moved };
}
