import { supabase } from './supabase';
import { Course, Semester } from '../data/sampleData';
import geData from '../data/geCourses.json';
import courseCatalog from '../data/courseCatalog.json';
import { officialTitle } from './courseTitles';
import { onlineInSummer } from './onlineCourses';
import { parseTerm, termKey } from './studentProfile';

// ---------- Curriculum (public tables: programs, requirement_groups, requirement_courses) ----------

export interface RequirementCourse {
  code: string;
  title: string;
  credits: number | null;
  prerequisites: string | null;
  min_grade: string | null;
  alternates: string[]; // codes the program officially accepts
  equivalents: string[]; // codes that may substitute; confirm with advisor
  is_secondary: boolean;
  notes: string | null;
  offered_terms?: string[]; // [] = Autumn and Spring; ['Autumn'] / ['Spring'] = that season only; ['None'] = not on the current schedule
  min_standing?: number | null; // earned credit hours needed before taking it (30 sophomore, 60 junior, 90 senior)
  waived?: { note: string; when_taken?: string | null; by: string } | null; // set by a special program's adjustments
}

export interface RequirementGroup {
  id: string;
  title: string;
  kind: 'all' | 'choose_courses' | 'choose_credits' | 'manual' | 'ge';
  min_courses: number | null;
  min_credits: number | null;
  max_secondary_credits: number | null;
  code_pattern: string | null;
  exclude_codes: string[];
  notes: string | null;
  ge_category?: string | null; // for kind 'ge': writing, math, sbs, arts, history, natsci, diversity, theme-citizenship, theme-other
  courses: RequirementCourse[];
}

// How a special program changes the student's degree (programs.adjustments)
export interface ProgramAdjustments {
  substitute?: { code: string; with: string[]; note?: string }[]; // these courses also satisfy `code`
  waive?: { code: string; note: string; when_taken?: string | null }[]; // `code` isn't needed (once when_taken is on the plan)
  colleges?: string[]; // a special program with no parent degree is open only to these colleges' degrees (e.g. ASC Honors)
}

export interface Program {
  id: string; // for a cohort version, the base program's id (what students save)
  version_id?: string; // the version's own id, when it differs from id
  kind: 'degree' | 'specialization' | 'minor' | 'special';
  name: string;
  college: string;
  parent_id: string | null; // the degree a specialization belongs to
  catalog: string;
  min_total_credits: number | null;
  min_gpa: number | null;
  notes: string | null;
  source_url: string | null;
  excluded_programs: string[]; // students in these programs can't add this minor (a degree id = anyone in that degree)
  entry_from: string | null; // first entering term this version applies to ('autumn-2022'); null = open-ended
  entry_through: string | null; // last entering term it applies to
  version_of: string | null; // the base program, for an older/newer cohort version
  requires_programs: string[]; // specializations a special program's members must have
  adjustments: ProgramAdjustments;
  groups: RequirementGroup[];
}

// One student's requirements: their degree, its specializations, every minor, and their special programs,
// each in the version for the term the student entered Ohio State.
export interface Curriculum {
  degree: Program;
  specializations: Program[];
  minors: Program[];
  specialPrograms: Program[]; // the ones the student is in (honors, IBE, ...)
  availableSpecialPrograms: Program[]; // every special program open to this degree, for pickers
  entryTerm: string | null; // e.g. 'autumn-2024'
  cohortNotes: string[]; // where BuckAI had to use a curriculum version that doesn't match the entry term
}

// Every college's programs (Fisher, Engineering, ...), loaded once. Cohort versions (version_of set) are kept
// apart so pickers list each program once.
export interface CurriculumLibrary {
  degrees: Program[];
  specializations: Program[];
  minors: Program[];
  specialPrograms: Program[];
  versions: Program[];
}

export const DEFAULT_DEGREE_ID = 'fisher-bsba'; // students who haven't picked a degree (the original Fisher pilot)

export interface Cohort {
  entryTerm?: string | null; // first Ohio State term, e.g. 'autumn-2024'
  specialProgramIds?: string[];
}

export const termLabel = (id: string | null | undefined) => {
  const t = id ? parseTerm({ id }) : null;
  return t ? `${t.season} ${t.year}` : '';
};

const entryKey = (id: string | null | undefined) => {
  const t = id ? parseTerm({ id }) : null;
  return t ? termKey(t.season, t.year) : null;
};

// Who a version is for, e.g. "students who entered Autumn 2022 through Spring 2027"
export function entryWindowLabel(p: Pick<Program, 'entry_from' | 'entry_through'>): string {
  if (p.entry_from && p.entry_through) return `students who entered ${termLabel(p.entry_from)} through ${termLabel(p.entry_through)}`;
  if (p.entry_from) return `students who entered ${termLabel(p.entry_from)} or later`;
  if (p.entry_through) return `students who entered ${termLabel(p.entry_through)} or earlier`;
  return 'all entering classes';
}

// The version of a program for a student who entered in `entryTerm`. With no exact match, the closest
// version is used and a note says so (e.g. Fisher's Autumn 2027 curriculum isn't published yet).
export function resolveVersion(library: CurriculumLibrary, base: Program, entryTerm: string | null | undefined): { program: Program; note: string | null } {
  const family = [base, ...library.versions.filter((v) => v.version_of === base.id)];
  const key = entryKey(entryTerm);
  const as = (v: Program): Program => (v === base ? base : { ...v, id: base.id, version_id: v.id, version_of: null });
  if (key == null) return { program: base, note: null };
  const fits = (v: Program) => {
    const from = entryKey(v.entry_from);
    const through = entryKey(v.entry_through);
    return (from == null || key >= from) && (through == null || key <= through);
  };
  const match = family.find(fits);
  if (match) return { program: as(match), note: null };
  // Closest window: how many terms the entry term falls outside it
  const distance = (v: Program) => {
    const from = entryKey(v.entry_from);
    const through = entryKey(v.entry_through);
    return from != null && key < from ? from - key : through != null && key > through ? key - through : 0;
  };
  const closest = [...family].sort((a, b) => distance(a) - distance(b))[0];
  return {
    program: as(closest),
    note:
      `${base.name}: BuckAI only has the requirements for ${entryWindowLabel(closest)} (${closest.catalog}). ` +
      `You entered ${termLabel(entryTerm)}, so your requirements may differ. Confirm them with your advisor.`,
  };
}

// Applies special programs' substitutions and waivers to a degree or specialization.
function applyAdjustments(program: Program, specials: Program[]): Program {
  const subs = specials.flatMap((sp) => (sp.adjustments.substitute ?? []).map((a) => ({ ...a, by: sp.name })));
  const waives = specials.flatMap((sp) => (sp.adjustments.waive ?? []).map((a) => ({ ...a, by: sp.name })));
  if (!subs.length && !waives.length) return program;
  return {
    ...program,
    groups: program.groups.map((g) => ({
      ...g,
      courses: g.courses.map((c) => {
        const sub = subs.filter((a) => norm(a.code) === norm(c.code));
        const waive = waives.find((a) => norm(a.code) === norm(c.code));
        if (!sub.length && !waive) return c;
        return {
          ...c,
          alternates: [...c.alternates, ...sub.flatMap((a) => a.with)],
          notes: [c.notes, ...sub.map((a) => `${a.by}: ${a.note ?? `${a.with.join(' or ')} counts for this course`}.`)].filter(Boolean).join(' ') || null,
          waived: waive ? { note: waive.note, when_taken: waive.when_taken ?? null, by: waive.by } : c.waived,
        };
      }),
    })),
  };
}

// Special programs a degree's students can join: the degree's own, plus university-wide ones (no parent)
export const ASC_COLLEGE = 'College of Arts and Sciences';

// Special programs a degree's students can join: the degree's own, college-wide ones (adjustments.colleges, like ASC
// Honors), and university-wide ones (no parent, no college list, like University Honors).
export const specialProgramsFor = (library: CurriculumLibrary, degreeId: string) => {
  const college = library.degrees.find((p) => p.id === degreeId)?.college;
  return library.specialPrograms.filter((p) =>
    p.parent_id ? p.parent_id === degreeId : !p.adjustments?.colleges?.length || (!!college && p.adjustments.colleges.includes(college)),
  );
};

// Arts and Sciences majors hang off a college degree (BA, BS, BFA, ...), and a student can have two (a double major).
export const isAscDegree = (p: Pick<Program, 'college'> | null | undefined) => p?.college === ASC_COLLEGE;

export function curriculumFor(library: CurriculumLibrary, degreeId?: string | null, cohort: Cohort = {}): Curriculum {
  const baseDegree =
    library.degrees.find((p) => p.id === degreeId) ?? library.degrees.find((p) => p.id === DEFAULT_DEGREE_ID) ?? library.degrees[0];
  const entryTerm = cohort.entryTerm ?? null;
  const notes: string[] = [];
  const resolve = (p: Program) => {
    const r = resolveVersion(library, p, entryTerm);
    if (r.note) notes.push(r.note);
    return r.program;
  };
  const available = specialProgramsFor(library, baseDegree.id);
  const specials = (cohort.specialProgramIds ?? [])
    .map((id) => available.find((p) => p.id === id))
    .filter((p): p is Program => !!p)
    .map(resolve);
  const degree = applyAdjustments(resolve(baseDegree), specials);
  return {
    degree,
    specializations: library.specializations
      .filter((p) => (p.parent_id ?? DEFAULT_DEGREE_ID) === baseDegree.id)
      .map((p) => applyAdjustments(resolveVersion(library, p, entryTerm).program, specials)),
    minors: library.minors,
    specialPrograms: specials,
    availableSpecialPrograms: available.map((p) => resolveVersion(library, p, entryTerm).program),
    entryTerm,
    cohortNotes: notes,
  };
}

// The degree, specializations, and special programs whose courses the plan has to cover.
const requiredPrograms = (c: Curriculum) => [c.degree, ...c.specializations, ...c.specialPrograms];

// Supabase returns at most 1,000 rows per request, and there are over 2,000 requirement courses, so read in pages.
// The tie-breaker column keeps the order stable from page to page.
async function selectAll(table: string, columns: string, tieBreaker: string): Promise<{ data: any[]; error: any }> {
  const PAGE = 1000;
  const data: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await supabase.from(table).select(columns).order('sort_order').order(tieBreaker).range(from, from + PAGE - 1);
    if (res.error) return { data, error: res.error };
    data.push(...(res.data ?? []));
    if ((res.data ?? []).length < PAGE) return { data, error: null };
  }
}

const PROGRAM_COLUMNS = 'id, kind, name, college, parent_id, catalog, min_total_credits, min_gpa, notes, source_url, excluded_programs';
const COHORT_COLUMNS = 'entry_from, entry_through, version_of, requires_programs, adjustments';

export async function loadCurriculum(): Promise<CurriculumLibrary> {
  // A database without the cohort columns yet (migration 20261104010000) still loads, without cohort versions
  const loadPrograms = async () => {
    const res = await selectAll('programs', `${PROGRAM_COLUMNS}, ${COHORT_COLUMNS}`, 'id');
    return res.error?.code === '42703' ? selectAll('programs', PROGRAM_COLUMNS, 'id') : res;
  };
  const [programs, groups, courses] = await Promise.all([
    loadPrograms(),
    selectAll(
      'requirement_groups',
      'id, program_id, title, kind, min_courses, min_credits, max_secondary_credits, code_pattern, exclude_codes, notes, ge_category',
      'id',
    ),
    selectAll(
      'requirement_courses',
      'group_id, code, title, credits, prerequisites, min_grade, alternates, equivalents, is_secondary, notes, offered_terms, min_standing',
      'id',
    ),
  ]);
  const error = programs.error || groups.error || courses.error;
  if (error) throw error;

  const num = (v: unknown) => (v == null ? null : Number(v));
  const byProgram = new Map<string, RequirementGroup[]>();
  const groupById = new Map<string, RequirementGroup>();
  for (const g of groups.data ?? []) {
    const group: RequirementGroup = {
      ...(g as any),
      min_credits: num(g.min_credits),
      max_secondary_credits: num(g.max_secondary_credits),
      courses: [],
    };
    groupById.set(g.id, group);
    byProgram.set(g.program_id, [...(byProgram.get(g.program_id) ?? []), group]);
  }
  for (const c of courses.data ?? []) {
    // Some seeded titles are track labels or outdated names; OSU Class Search has the official one
    // Credits a sheet leaves out (several minor electives) come from the course catalog
    const credits = num(c.credits) ?? (courseCatalog as unknown as Record<string, [number | null, string]>)[norm(c.code)]?.[0] ?? null;
    groupById.get(c.group_id)?.courses.push({ ...(c as any), title: officialTitle(c.code) ?? c.title, credits });
  }
  const all: Program[] = (programs.data ?? []).map((p: any) => ({
    ...p,
    min_total_credits: num(p.min_total_credits),
    min_gpa: num(p.min_gpa),
    // Older databases may not have the cohort columns yet
    entry_from: p.entry_from ?? null,
    entry_through: p.entry_through ?? null,
    version_of: p.version_of ?? null,
    requires_programs: p.requires_programs ?? [],
    adjustments: p.adjustments ?? {},
    groups: byProgram.get(p.id) ?? [],
  }));
  const heads = all.filter((p) => !p.version_of);
  const degrees = heads.filter((p) => p.kind === 'degree');
  if (!degrees.length) throw new Error('Curriculum has no degree programs.');
  return {
    degrees,
    specializations: heads.filter((p) => p.kind === 'specialization'),
    minors: heads.filter((p) => p.kind === 'minor'),
    specialPrograms: heads.filter((p) => p.kind === 'special'),
    versions: all.filter((p) => p.version_of),
  };
}

// Best guess at the degree named in free text such as "Mechanical Engineering", "Finance (BS Business Admin)", or an
// Arts and Sciences major like "Psychology - BS" (that major's degree: BS here, BA when the text doesn't say).
export function guessDegree(library: CurriculumLibrary, major: string): string | null {
  const text = major.toLowerCase();
  const match = library.degrees.find(
    (p) => p.id !== DEFAULT_DEGREE_ID && !isAscDegree(p) && text.includes(p.name.replace(/^BS\s+/i, '').toLowerCase()),
  );
  if (match) return match.id;
  if (/business|bsba/.test(text)) return null;
  const asc = library.specializations.filter((p) => isAscDegree(p) && text.includes(ascMajorBase(p.name)));
  if (!asc.length) return null;
  const want = /\bb\.?\s?s\.?\b|bachelor of science/.test(text) ? 'asc-bs'
    : /\bbfa\b|fine arts/.test(text) ? 'asc-bfa'
    : /\bbme\b|music education/.test(text) ? 'asc-bme'
    : /\bbm\b|bachelor of music/.test(text) ? 'asc-bm'
    : /\bbsd\b|science in design/.test(text) ? 'asc-bsd'
    : /\bbae\b|art education/.test(text) ? 'asc-bae'
    : 'asc-ba';
  return (asc.find((p) => p.parent_id === want) ?? asc[0]).parent_id;
}

// "Biology: Pre-Health Professions" -> "biology"; "Music: Composition (BM)" -> "music"
const ascMajorBase = (name: string) => name.split(/[:(]/)[0].trim().toLowerCase();

// Best guess at specializations named in free text such as "Finance (BS Business Admin)"
// or "Finance + Tech Innovation". Programs that share a name (Operations tracks) count once.
export function guessSpecializations(curriculum: Curriculum, major: string): string[] {
  const text = major.toLowerCase();
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const p of curriculum.specializations) {
    const base = p.name.split(' (')[0].toLowerCase();
    // An Arts and Sciences track ("Biology: Pre-Health Professions") also matches its major's name alone ("Biology")
    const matches = text.includes(base) || (isAscDegree(p) && text.includes(ascMajorBase(p.name)));
    // One guess per Arts and Sciences major: its tracks share a name, so the student picks the track
    const key = isAscDegree(p) ? ascMajorBase(p.name) : base;
    if (seen.has(key) || !matches) continue;
    seen.add(key);
    ids.push(p.id);
  }
  return ids;
}

// ---------- Changing a student's programs from the chat ----------

const baseName = (name: string) => name.split(' (')[0].trim().toLowerCase();

// The program a name like "Finance", "Tech Innovation", or "Technology Innovation (BSBA)" refers to.
export function findProgram(list: Program[], name: string): Program | undefined {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  const words = (s: string) => s.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && w !== 'minor');
  // Whole words only, so "CS minor" doesn't match "Business Analytics Minor"
  const within = (a: string, b: string) => ` ${a} `.includes(` ${b} `);
  // "Tech" for "Technology", "Architecture" for "Architectural"
  const sameWord = (w: string, x: string) =>
    x.startsWith(w) || w.startsWith(x) || (w.length >= 8 && x.length >= 8 && w.slice(0, -2) === x.slice(0, w.length - 2));
  return (
    list.find((p) => p.name.toLowerCase() === n) ??
    list.find((p) => baseName(p.name) === baseName(n)) ??
    list.find((p) => within(baseName(n), baseName(p.name)) || within(baseName(p.name), baseName(n))) ??
    // "Tech Innovation" for "Technology Innovation": every word matches a word of the program's name
    list.find((p) => {
      const ws = words(baseName(n));
      const pw = words(baseName(p.name));
      return ws.length > 0 && ws.every((w) => pw.some((x) => sameWord(w, x)));
    })
  );
}

// Whether a course counts toward a program: listed (or an accepted alternate), or matches an elective pattern.
export function programIncludes(program: Program, code: string): boolean {
  const c = norm(code);
  return program.groups.some(
    (g) =>
      g.kind !== 'ge' &&
      (g.courses.some((r) => norm(r.code) === c || r.alternates.some((a) => norm(a) === c)) ||
        (!!g.code_pattern && new RegExp(g.code_pattern, 'i').test(c) && !g.exclude_codes.some((x) => norm(x) === c))),
  );
}

// How the major reads elsewhere in the app: "Finance + Tech Innovation (BSBA)" or "BS Mechanical Engineering: Design"
export function majorLabel(curriculum: Curriculum, specializationIds: string[]): string {
  const names = specializationIds.map((id) => curriculum.specializations.find((p) => p.id === id)?.name).filter(Boolean);
  if (curriculum.degree.id === DEFAULT_DEGREE_ID) return names.length ? `${names.join(' + ')} (BSBA)` : '';
  return names.length ? `${curriculum.degree.name}: ${names.join(' + ')}` : curriculum.degree.name;
}

// ---------- Matching a student's classes to requirements ----------

export type ItemState = 'done' | 'in_progress' | 'planned' | 'missing';

interface TakenCourse {
  code: string;
  credits: number;
  grade: string | null;
  term: string;
  termIndex: number; // order of the term in the student's plan
  state: Exclude<ItemState, 'missing'>;
}

const norm = (code: string) => code.trim().toUpperCase().replace(/\s+/g, ' ');

// "ECON 2001" matches ECON 2001.01/.02; a code with a decimal must match exactly.
// An honors section counts for the regular course: "ACCTMIS 3200" matches ACCTMIS 3200H (not the other way).
function codeMatches(required: string, taken: string): boolean {
  const r = norm(required);
  const t = norm(taken);
  return r === t || t === r + 'H' || (!r.includes('.') && t.startsWith(r + '.')) || (r.includes('.') && t === r + 'H');
}

export function courseGrade(course: Course): string | null {
  if (course.grade) return course.grade;
  const m = /Grade:\s*(.+)$/i.exec(course.notes ?? '');
  return m ? m[1].trim() : null;
}

const FAILING = new Set(['E', 'EN', 'F', 'U', 'W', 'I', 'IX', 'NG', 'NR']);
const GRADE_ORDER = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'E'];
const GRADE_POINTS: Record<string, number> = { A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, 'C-': 1.7, 'D+': 1.3, D: 1, E: 0 };

function passes(grade: string | null, minGrade: string | null): boolean {
  if (!grade) return true;
  const g = grade.toUpperCase();
  if (FAILING.has(g)) return false;
  if (!minGrade || !GRADE_ORDER.includes(g)) return true; // EM, S, transfer credit, etc.
  return GRADE_ORDER.indexOf(g) <= GRADE_ORDER.indexOf(minGrade.toUpperCase());
}

function flatten(semesters: Semester[]): TakenCourse[] {
  return semesters.flatMap((s, i) =>
    s.courses.map((c) => ({
      code: norm(c.code),
      credits: Number(c.credits) || 0,
      grade: courseGrade(c),
      term: s.name,
      termIndex: i,
      state: s.status === 'completed' ? 'done' : s.status === 'in-progress' ? 'in_progress' : 'planned',
    })),
  );
}

const STATE_RANK: Record<ItemState, number> = { done: 0, in_progress: 1, planned: 2, missing: 3 };

export interface RequirementItem {
  code: string;
  title: string;
  credits: number | null;
  state: ItemState;
  takenAs?: string; // the student's course code, when it differs (equivalent or section)
  term?: string;
  viaEquivalent?: boolean;
  issue?: string; // e.g. grade below the minimum
  notes?: string | null;
}

export interface GroupProgress {
  group: RequirementGroup;
  state: ItemState | 'manual';
  items: RequirementItem[]; // what counts toward the group
  creditsCounted: number;
  creditsNeeded: number | null;
  coursesCounted: number;
  coursesNeeded: number | null;
}

export interface ProgramProgress {
  program: Program;
  groups: GroupProgress[];
}

function bestMatch(req: RequirementCourse, taken: TakenCourse[], used: Set<TakenCourse>) {
  let best: { t: TakenCourse; viaEquivalent: boolean; ok: boolean } | null = null;
  for (const t of taken) {
    if (used.has(t)) continue;
    const direct = codeMatches(req.code, t.code) || req.alternates.some((a) => codeMatches(a, t.code));
    const viaEquivalent = !direct && req.equivalents.some((e) => codeMatches(e, t.code));
    if (!direct && !viaEquivalent) continue;
    const ok = t.state !== 'done' || passes(t.grade, req.min_grade);
    const candidate = { t, viaEquivalent, ok };
    if (
      !best ||
      (ok && !best.ok) ||
      (ok === best.ok && STATE_RANK[t.state] < STATE_RANK[best.t.state])
    ) {
      best = candidate;
    }
  }
  return best;
}

function itemFrom(req: RequirementCourse, match: ReturnType<typeof bestMatch>): RequirementItem {
  if (!match) return { code: req.code, title: req.title, credits: req.credits, state: 'missing', notes: req.notes };
  const { t, viaEquivalent, ok } = match;
  const sameCourse = norm(req.code) === t.code || codeMatches(req.code, t.code);
  return {
    code: req.code,
    title: req.title,
    // An accepted alternate can carry different hours (CHEM 1210 for CHEM 1250); count what the student took
    credits: sameCourse ? req.credits ?? t.credits : t.credits || req.credits,
    state: ok ? t.state : 'missing',
    takenAs: norm(req.code) === t.code ? undefined : t.code,
    term: t.term,
    viaEquivalent,
    issue: ok ? undefined : `Earned ${t.grade}${req.min_grade ? `; needs ${req.min_grade} or higher` : ''}`,
    notes: viaEquivalent ? 'Counted as an equivalent. Confirm with your advisor.' : req.notes,
  };
}

// A required course a special program waives: met outright, or once the course that triggers the waiver
// (ACCTMIS 3100H waives BUSOBA 2321) is taken or planned.
function waivedItem(req: RequirementCourse, item: RequirementItem, taken: TakenCourse[]): RequirementItem {
  const w = req.waived!;
  if (!w.when_taken) return { ...item, state: 'done', takenAs: 'Waived', issue: undefined, notes: `${w.by}: ${w.note}.` };
  const trigger = taken
    .filter((t) => codeMatches(w.when_taken!, t.code) && (t.state !== 'done' || passes(t.grade, null)))
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state])[0];
  if (!trigger) return { ...item, notes: `${w.by}: waived if you take ${w.when_taken}.` };
  return { ...item, state: trigger.state, takenAs: `Waived (${trigger.code})`, term: trigger.term, issue: undefined, notes: `${w.by}: ${w.note}.` };
}

function rollup(states: ItemState[]): ItemState {
  return states.reduce<ItemState>((worst, s) => (STATE_RANK[s] > STATE_RANK[worst] ? s : worst), 'done');
}

function checkGroup(group: RequirementGroup, taken: TakenCourse[], used: Set<TakenCourse>): GroupProgress {
  const base = { group, creditsCounted: 0, creditsNeeded: group.min_credits, coursesCounted: 0, coursesNeeded: group.min_courses };

  if (group.kind === 'manual') return { ...base, state: 'manual', items: [] };

  if (group.kind === 'all') {
    const items = group.courses.map((req) => {
      const m = bestMatch(req, taken, used);
      if (m?.ok) used.add(m.t);
      const item = itemFrom(req, m);
      return item.state === 'missing' && req.waived ? waivedItem(req, item, taken) : item;
    });
    return {
      ...base,
      state: rollup(items.map((i) => i.state)),
      items,
      coursesCounted: items.filter((i) => i.state !== 'missing').length,
      coursesNeeded: items.length,
    };
  }

  // choose_courses / choose_credits: gather every usable match, best first
  const candidates: { req: RequirementCourse; m: NonNullable<ReturnType<typeof bestMatch>> }[] = [];
  const claimed = new Set<TakenCourse>();
  for (const req of group.courses) {
    const m = bestMatch(req, taken, new Set([...used, ...claimed]));
    if (m?.ok) {
      candidates.push({ req, m });
      claimed.add(m.t);
    }
  }
  if (group.code_pattern) {
    const pattern = new RegExp(group.code_pattern, 'i');
    for (const t of taken) {
      if (used.has(t) || claimed.has(t) || !pattern.test(t.code)) continue;
      if (group.exclude_codes.some((x) => codeMatches(x, t.code))) continue;
      if (t.state === 'done' && !passes(t.grade, null)) continue;
      candidates.push({
        req: { code: t.code, title: 'Elective', credits: t.credits, prerequisites: null, min_grade: null, alternates: [], equivalents: [], is_secondary: false, notes: null },
        m: { t, viaEquivalent: false, ok: true },
      });
      claimed.add(t);
    }
  }
  candidates.sort((a, b) => STATE_RANK[a.m.t.state] - STATE_RANK[b.m.t.state]);

  const items: RequirementItem[] = [];
  let credits = 0;
  let secondary = 0;
  for (const { req, m } of candidates) {
    if (group.kind === 'choose_courses' && items.length >= (group.min_courses ?? 1)) break;
    if (group.kind === 'choose_credits' && credits >= (group.min_credits ?? 0)) break;
    const c = codeMatches(req.code, m.t.code) ? req.credits ?? m.t.credits : m.t.credits || req.credits || 0;
    if (req.is_secondary && group.max_secondary_credits != null) {
      if (secondary + c > group.max_secondary_credits) continue;
      secondary += c;
    }
    credits += c;
    used.add(m.t);
    items.push(itemFrom(req, m));
  }

  const enough =
    group.kind === 'choose_courses' ? items.length >= (group.min_courses ?? 1) : credits >= (group.min_credits ?? 0);
  return {
    ...base,
    state: enough ? rollup(items.map((i) => i.state)) : 'missing',
    items,
    creditsCounted: credits,
    coursesCounted: items.length,
  };
}

export function checkProgram(program: Program, semesters: Semester[]): ProgramProgress {
  const taken = flatten(semesters);
  const used = new Set<TakenCourse>();
  const ge = checkGe(program.groups.filter((g) => g.kind === 'ge'), taken);
  return { program, groups: program.groups.map((g) => (g.kind === 'ge' ? ge.get(g)! : checkGroup(g, taken, used))) };
}

// ---------- General Education (GEN) ----------
// Course categories come from the registrar's GEN tags and ASC's approved lists (src/data/geCourses.json,
// built by scripts/build_ge_data.py). OSU rules applied here:
// - each GE category needs its own course (one course can't fill two GE categories);
// - GE Foundations may also count toward the business foundation (ENGLISH 1110, ECON 2001, ...);
// - a Theme is one 4-credit course, or two courses of 3+ credits from different subjects, in that Theme;
// - Citizenship is required, plus one other Theme.

interface GeEntry {
  title: string;
  credits: number | null;
  categories: string[];
  terms: string[];
}

const GE_COURSES = (geData as unknown as { courses: Record<string, GeEntry> }).courses;
const GE_BY_BASE = new Map<string, GeEntry[]>();
for (const [code, entry] of Object.entries(GE_COURSES)) {
  const base = code.replace(/\.\d{2}H?$/, '');
  GE_BY_BASE.set(base, [...(GE_BY_BASE.get(base) ?? []), entry]);
}

export const GE_NAMES: Record<string, string> = {
  writing: 'Writing & Information Literacy',
  math: 'Mathematical & Quantitative Reasoning',
  sbs: 'Social & Behavioral Sciences',
  arts: 'Literary, Visual & Performing Arts',
  history: 'Historical & Cultural Studies',
  natsci: 'Natural Sciences',
  diversity: 'Race, Ethnicity & Gender Diversity',
  'theme-citizenship': 'Citizenship for a Diverse & Just World',
  'theme-lived-environments': 'Lived Environments',
  'theme-sustainability': 'Sustainability',
  'theme-health': 'Health & Well-being',
  'theme-traditions': 'Traditions, Cultures & Transformations',
  'theme-origins': 'Origins & Evolution',
  'theme-number-nature-mind': 'Number, Nature, Mind',
  'theme-migration': 'Migration, Mobility & Immobility',
};
const OTHER_THEMES = Object.keys(GE_NAMES).filter((c) => c.startsWith('theme-') && c !== 'theme-citizenship');

// GE categories for a course code. A code with a section number (ENGLISH 2367.01) must match exactly
// (or its plain number); "ENGLISH 1110" without one gets only the categories every section shares,
// since sections of one number can carry different GE tags.
export function geCategories(code: string): string[] {
  const c = norm(code);
  const base = c.replace(/\.\d{2}H?$/, '');
  if (GE_COURSES[c]) return GE_COURSES[c].categories;
  if (c !== base) return GE_COURSES[base]?.categories ?? [];
  const sections = GE_BY_BASE.get(base) ?? [];
  return sections.length ? sections[0].categories.filter((cat) => sections.every((e) => e.categories.includes(cat))) : [];
}

export function geCourseInfo(code: string): GeEntry | null {
  const c = norm(code);
  return GE_COURSES[c] ?? GE_COURSES[c.replace(/\.\d{2}H?$/, '')] ?? GE_BY_BASE.get(c)?.[0] ?? null;
}

// Real GE courses in a category, for suggestions: ones offered both Autumn 2026 and Spring 2027 first,
// then lower-level ones, one per subject so the list shows a range.
export function geExamples(category: string, count = 6): string[] {
  const cats = category === 'theme-other' ? OTHER_THEMES : [category];
  const minCredits = category === 'natsci' ? 4 : 3;
  const seen = new Set<string>();
  return Object.entries(GE_COURSES)
    // Engineering-only sections aren't useful suggestions for business students
    .filter(([, e]) => e.categories.some((x) => cats.includes(x)) && (e.credits ?? 0) >= minCredits && e.terms.length && !/engineering/i.test(e.title))
    .sort(([a, x], [b, y]) => y.terms.length - x.terms.length || Number(a.split(' ')[1]) - Number(b.split(' ')[1]))
    .filter(([code]) => !seen.has(code.split(' ')[0]) && !!seen.add(code.split(' ')[0]))
    .slice(0, count)
    .map(([code, e]) => `${code} ${e.title} (${e.credits} cr${category === 'theme-other' ? `, ${GE_NAMES[e.categories.find((x) => cats.includes(x))!]}` : ''})`);
}

const subject = (code: string) => code.split(' ')[0];
const theme = (cat: string) => GE_NAMES[cat] ?? cat;

function checkGe(groups: RequirementGroup[], taken: TakenCourse[]): Map<RequirementGroup, GroupProgress> {
  // GE-tagged courses the student has (passing or not yet graded)
  const pool = taken
    .filter((t) => !(t.state === 'done' && !passes(t.grade, null)))
    .map((t) => ({ t, cats: geCategories(t.code), credits: t.credits || geCourseInfo(t.code)?.credits || 0 }))
    .filter((x) => x.cats.length);
  type Pick = typeof pool[number];
  type Option = { picks: Pick[]; cat: string };

  // Every way each group can be met, as sets of 1-2 courses
  const optionsFor = (g: RequirementGroup): Option[] => {
    const cat = g.ge_category ?? '';
    const min = g.min_credits ?? 3;
    const out: Option[] = [];
    const cats = cat === 'theme-other' ? OTHER_THEMES : [cat];
    for (const c of cats) {
      const inCat = pool.filter((p) => p.cats.includes(c));
      const isTheme = c.startsWith('theme-');
      for (const p of inCat) if (p.credits >= (isTheme ? 4 : min)) out.push({ picks: [p], cat: c });
      for (let i = 0; i < inCat.length; i++)
        for (let j = i + 1; j < inCat.length; j++) {
          const [a, b] = [inCat[i], inCat[j]];
          if (isTheme ? a.credits >= 3 && b.credits >= 3 && subject(a.t.code) !== subject(b.t.code) : a.credits < min && a.credits + b.credits >= min)
            out.push({ picks: [a, b], cat: c });
        }
    }
    return out;
  };
  const options = groups.map(optionsFor);

  // Pick the assignment that meets the most groups, preferring finished classes over planned ones.
  const cost = (o: Option) => o.picks.reduce((n, p) => n + STATE_RANK[p.t.state] + 1, 0);
  let best: { met: number; cost: number; choice: (Option | null)[] } = { met: -1, cost: Infinity, choice: [] };
  const choice: (Option | null)[] = [];
  const usedNow = new Set<Pick>();
  const search = (i: number, met: number, c: number) => {
    if (met + (groups.length - i) < best.met) return;
    if (i === groups.length) {
      if (met > best.met || (met === best.met && c < best.cost)) best = { met, cost: c, choice: [...choice] };
      return;
    }
    for (const o of options[i]) {
      if (o.picks.some((p) => usedNow.has(p))) continue;
      o.picks.forEach((p) => usedNow.add(p));
      choice.push(o);
      search(i + 1, met + 1, c + cost(o));
      choice.pop();
      o.picks.forEach((p) => usedNow.delete(p));
    }
    choice.push(null);
    search(i + 1, met, c);
    choice.pop();
  };
  search(0, 0, 0);

  const usedFinal = new Set(best.choice.flatMap((o) => o?.picks ?? []));
  const result = new Map<RequirementGroup, GroupProgress>();
  groups.forEach((g, i) => {
    const o = best.choice[i];
    const base = { group: g, creditsNeeded: g.min_credits, coursesNeeded: null };
    const item = (p: Pick, cat: string, issue?: string): RequirementItem => ({
      code: p.t.code,
      title: geCourseInfo(p.t.code)?.title ?? p.t.code,
      credits: p.credits,
      state: issue ? 'missing' : p.t.state,
      term: p.t.term,
      issue,
      notes: g.ge_category === 'theme-other' ? `${theme(cat)} Theme` : null,
    });
    if (o) {
      result.set(g, {
        ...base,
        state: rollup(o.picks.map((p) => p.t.state)),
        items: o.picks.map((p) => item(p, o.cat)),
        creditsCounted: o.picks.reduce((n, p) => n + p.credits, 0),
        coursesCounted: o.picks.length,
      });
      return;
    }
    // Not met: show a course that's partway there (e.g. one 3-credit Theme course), if any
    const cats = g.ge_category === 'theme-other' ? OTHER_THEMES : [g.ge_category ?? ''];
    const partial = pool.find((p) => !usedFinal.has(p) && p.cats.some((c) => cats.includes(c)));
    const cat = partial?.cats.find((c) => cats.includes(c)) ?? '';
    const issue = !partial
      ? undefined
      : cat.startsWith('theme-')
      ? `Needs one more 3+ credit ${theme(cat)} course from a subject other than ${subject(partial.t.code)} (or one 4-credit course in a Theme)`
      : `Needs ${g.min_credits ?? 3} credit hours in this category`;
    result.set(g, {
      ...base,
      state: 'missing',
      items: partial ? [item(partial, cat, issue)] : [],
      creditsCounted: 0,
      coursesCounted: 0,
    });
  });
  return result;
}

// ---------- Prerequisites for current and planned classes ----------

export interface PrereqWarning {
  code: string;
  term: string;
  missing: string[];
  planned: boolean; // in a planned term (fixable by moving it); false = a class the student is taking now
}

// Turns "BUSMHR 2000, 2292; ECON 2001 & ECON 2002; MATH 1131/1151 or 1161" into clauses, each a list
// of codes where any one satisfies it. A clause that allows concurrent enrollment can be met in the
// same term. Clauses that name no course (standing, placement, permission) are skipped; rules too
// tangled to read ("...; or ...") return null.
interface PrereqClause {
  codes: string[];
  sameTermOk: boolean;
}

function parsePrereqs(text: string): PrereqClause[] | null {
  const parts = text.split(';').map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => /^or\b/i.test(p))) return null;
  const clauses: PrereqClause[] = [];
  for (const part of parts) {
    for (const clause of part.split(/\s*&\s*|\s+and\s+/i)) {
      if (!clause) continue;
      const sameTermOk = /concur/i.test(clause);
      const codes: string[] = [];
      let dept = '';
      for (const m of clause.matchAll(/\b([A-Z]{3,8})\s+(\d{4}(?:\.\d{2})?H?)|\b(\d{4}(?:\.\d{2})?H?)\b/g)) {
        if (m[1]) dept = m[1];
        const num = m[2] ?? m[3];
        if (dept && num) codes.push(`${dept} ${num}`);
      }
      if (!codes.length) continue;
      if (/\bor\b|\//i.test(clause)) clauses.push({ codes, sameTermOk });
      else clauses.push(...codes.map((code) => ({ codes: [code], sameTermOk })));
    }
  }
  return clauses;
}

// Prerequisite codes match loosely: ECON 2001.01 accepts ECON 2001 and the other way around, and an
// honors section (ACCTMIS 2200H) counts for the regular course.
const baseCode = (code: string) => norm(code).replace(/\.\d{2}H?$/, '').replace(/(\d)H$/, '$1');

// `extra` adds programs outside the curriculum's required set (the declared minor) so their courses' prerequisites count too.
export function checkPrerequisites(curriculum: Curriculum, semesters: Semester[], extra: Program[] = []): PrereqWarning[] {
  const reqs = new Map<string, RequirementCourse>();
  // The minor's own sheet first: Fisher's International Business specialization lists BUSMHR 4020 after BUSMHR 4000,
  // but the minor only needs BUSMHR 2000
  for (const p of [...extra, ...requiredPrograms(curriculum)]) {
    for (const g of p.groups) for (const c of g.courses) if (c.prerequisites && !reqs.has(norm(c.code))) reqs.set(norm(c.code), c);
  }
  const equivalents = new Map<string, string[]>();
  for (const g of curriculum.degree.groups) for (const c of g.courses) equivalents.set(baseCode(c.code), [...c.alternates, ...c.equivalents]);

  // Courses a special program waives (BUSMHR 2292 for Accounting Honors) count as met prerequisites
  const waived = new Set<string>();
  for (const p of requiredPrograms(curriculum))
    for (const g of p.groups) for (const c of g.courses) if (c.waived && !c.waived.when_taken) waived.add(baseCode(c.code));

  const taken = flatten(semesters);
  const warnings: PrereqWarning[] = [];
  for (const t of taken) {
    if (t.state === 'done') continue;
    // An honors section's own prerequisites (ACCTMIS 3200H) before the regular course's (ACCTMIS 3200)
    const req = reqs.get(t.code) ?? [...reqs.values()].find((r) => codeMatches(r.code, t.code));
    if (!req?.prerequisites) continue;
    const clauses = parsePrereqs(req.prerequisites);
    if (!clauses) continue;
    const missing = clauses
      .filter(
        ({ codes: anyOf, sameTermOk }) =>
          !anyOf.some((code) => waived.has(baseCode(code))) &&
          !anyOf.some((code) =>
            taken.some(
              (x) =>
                (sameTermOk ? x.termIndex <= t.termIndex : x.termIndex < t.termIndex) &&
                (baseCode(code) === baseCode(x.code) ||
                  (equivalents.get(baseCode(code)) ?? []).some((e) => baseCode(e) === baseCode(x.code))) &&
                (x.state !== 'done' || passes(x.grade, null)),
            ),
          ),
      )
      .map(({ codes }) => codes.join(' or '));
    if (missing.length) warnings.push({ code: t.code, term: t.term, missing, planned: t.state === 'planned' });
  }
  return warnings;
}

// ---------- When a class can be taken: season offered, class standing, real course codes ----------

export interface ScheduleWarning {
  code: string;
  term: string;
  message: string;
  blocking: boolean; // false = advisory only (e.g. not on the current schedule yet)
}

const STANDING_NAMES: Record<number, string> = { 30: 'sophomore', 60: 'junior', 90: 'senior' };
const REAL_CODE = /^[A-Z][A-Z&]{1,9} \d{4}(\.\d{2})?[A-Z]?$/;
export const isPlaceholderCode = (code: string) => norm(code) !== 'ELECTIVE' && !REAL_CODE.test(norm(code));

export function checkSchedule(curriculum: Curriculum, semesters: Semester[], earnedCredits: number, extra: Program[] = []): ScheduleWarning[] {
  const reqs = new Map<string, RequirementCourse>();
  for (const p of [...requiredPrograms(curriculum), ...extra])
    for (const g of p.groups)
      for (const c of g.courses) {
        const prev = reqs.get(norm(c.code));
        if (!prev || (!prev.offered_terms?.length && c.offered_terms?.length) || (prev.min_standing == null && c.min_standing != null))
          reqs.set(norm(c.code), { ...prev, ...c, offered_terms: c.offered_terms?.length ? c.offered_terms : prev?.offered_terms, min_standing: c.min_standing ?? prev?.min_standing });
      }

  const warnings: ScheduleWarning[] = [];
  let creditsBefore = earnedCredits; // hours finished before each upcoming term
  for (const s of semesters) {
    if (s.status === 'completed') continue;
    const season = s.name.split(' ')[0];
    for (const c of s.courses) {
      const code = norm(c.code);
      if (s.status === 'planned' && isPlaceholderCode(code)) {
        warnings.push({ code, term: s.name, blocking: true, message: `"${c.code}" isn't a real course. Replace it with an actual course (or ELECTIVE for a free elective).` });
        continue;
      }
      if (s.status !== 'planned') continue;
      const req = reqs.get(code) ?? [...reqs.values()].find((r) => codeMatches(r.code, code));
      const offered = req?.offered_terms ?? [];
      if (offered.includes('None'))
        warnings.push({ code, term: s.name, blocking: false, message: `${code} isn't on the Autumn 2026 or Spring 2027 schedule; confirm with your advisor that it will be offered in ${s.name}.` });
      else if (offered.length && !offered.includes(season))
        warnings.push({ code, term: s.name, blocking: true, message: `${code} is offered ${offered.join('/')} only, but it's planned for ${s.name}.` });
      if (req?.min_standing && creditsBefore < req.min_standing)
        warnings.push({
          code,
          term: s.name,
          blocking: true,
          message: `${code} needs ${STANDING_NAMES[req.min_standing] ?? ''} standing (${req.min_standing}+ earned credit hours); the student will have about ${creditsBefore} before ${s.name}.`,
        });
    }
    // Tech Innovation: up to two Builders Studio courses in one semester
    const studios = s.courses.filter((c) => /^BUSADM (3801|3802|4803|4804)\b/.test(norm(c.code)));
    if (s.status === 'planned' && studios.length > 2)
      warnings.push({
        code: '',
        term: s.name,
        blocking: true,
        message: `${s.name} has ${studios.length} Builders Studio courses (${studios.map((c) => c.code).join(', ')}); Tech Innovation allows at most two in one semester.`,
      });
    const load = s.courses.reduce((n, c) => n + (Number(c.credits) || 0), 0);
    // Ohio State: 12+ hours is full time; more than 18 needs college approval
    if (s.status === 'planned' && load > 18)
      warnings.push({ code: '', term: s.name, blocking: true, message: `${s.name} has ${load} credit hours; keep it at 18 or fewer (more needs college approval).` });
    else if (s.status === 'planned' && load > 0 && load < 12 && !/summer/i.test(s.name))
      warnings.push({ code: '', term: s.name, blocking: false, message: `${s.name} has ${load} credit hours, below full time (12). That can affect financial aid; check with your advisor.` });
    creditsBefore += load;
  }
  return warnings;
}

// Official credit hours for a course: the program requirement data first, then the registrar's GE tags.
export function catalogCredits(curriculum: Curriculum | null, code: string): number | null {
  const c = norm(code);
  for (const p of curriculum ? [...requiredPrograms(curriculum), ...curriculum.minors] : [])
    for (const g of p.groups) for (const r of g.courses) if (r.credits != null && norm(r.code) === c) return r.credits;
  return GE_COURSES[c]?.credits ?? null;
}

// ---------- Whole-degree summary ----------

export interface DegreeAudit {
  degree: ProgramProgress;
  specializations: ProgramProgress[]; // a student may have more than one
  specialPrograms: ProgramProgress[]; // honors, IBE, ... (each checked on its own; its courses also count toward the major)
  minor: ProgramProgress | null; // the student's declared minor, which plans must cover too
  specialProgramWarnings: string[]; // e.g. Accounting Honors without the Accounting specialization
  entryTerm: string | null;
  cohortNotes: string[];
  specializationOptions: number; // how many specializations the degree offers (0 = none to choose)
  prereqWarnings: PrereqWarning[];
  scheduleWarnings: ScheduleWarning[];
  credits: { earned: number; inProgress: number; planned: number; required: number };
  specializationGpas: { name: string; gpa: number }[];
  // Courses counting toward more than one specialization. Fisher doesn't publish a rule for this,
  // so they're counted for each and flagged for the advisor to confirm.
  sharedCourses: string[];
}

export function auditDegree(
  curriculum: Curriculum,
  specializationIds: string[],
  semesters: Semester[],
  earnedCredits: number,
  minorName?: string | null, // the student's declared minor ("International Business" or its exact name)
): DegreeAudit {
  const declaredMinor = minorName?.trim() ? findProgram(curriculum.minors, minorName) : undefined;
  const specs = specializationIds
    .map((id) => curriculum.specializations.find((p) => p.id === id))
    .filter((p): p is Program => !!p);
  const specProgress = specs.map((spec) => checkProgram(spec, semesters));

  const allCourses = semesters.flatMap((s) => s.courses);
  const specializationGpas: DegreeAudit['specializationGpas'] = [];
  const usedBy = new Map<string, number>();
  for (const sp of specProgress) {
    let points = 0;
    let hours = 0;
    const used = new Set<string>();
    for (const g of sp.groups) {
      for (const item of g.items) {
        if (item.state === 'missing') continue;
        used.add(norm(item.takenAs ?? item.code));
        if (item.state !== 'done') continue;
        const course = allCourses.find((c) => norm(c.code) === norm(item.takenAs ?? item.code));
        const grade = course ? courseGrade(course)?.toUpperCase() : null;
        if (grade && grade in GRADE_POINTS) {
          points += GRADE_POINTS[grade] * (Number(course!.credits) || 0);
          hours += Number(course!.credits) || 0;
        }
      }
    }
    for (const code of used) usedBy.set(code, (usedBy.get(code) ?? 0) + 1);
    // Fisher requires a 2.00 GPA in each specialization and Arts and Sciences a 2.00 GPA in each major; Engineering has no such rule
    if (hours && (curriculum.degree.id === DEFAULT_DEGREE_ID || isAscDegree(curriculum.degree)))
      specializationGpas.push({ name: sp.program.name, gpa: Math.round((points / hours) * 100) / 100 });
  }
  const sum = (status: Semester['status']) =>
    semesters.filter((s) => s.status === status).reduce((n, s) => n + s.courses.reduce((m, c) => m + (Number(c.credits) || 0), 0), 0);

  const specialProgramWarnings = curriculum.specialPrograms.flatMap((sp) => {
    const missing = sp.requires_programs.filter((id) => !specializationIds.includes(id));
    if (!missing.length) return [];
    const names = missing.map((id) => curriculum.specializations.find((p) => p.id === id)?.name ?? id);
    return [`${sp.name} is for students in the ${names.join(' / ')} specialization, which isn't on your profile.`];
  });

  return {
    degree: checkProgram(curriculum.degree, semesters),
    specializations: specProgress,
    specialPrograms: curriculum.specialPrograms.map((sp) => checkProgram(sp, semesters)),
    minor: declaredMinor ? checkProgram(declaredMinor, semesters) : null,
    specialProgramWarnings,
    entryTerm: curriculum.entryTerm,
    cohortNotes: curriculum.cohortNotes,
    specializationOptions: curriculum.specializations.length,
    prereqWarnings: checkPrerequisites(curriculum, semesters, declaredMinor ? [declaredMinor] : []),
    scheduleWarnings: checkSchedule(curriculum, semesters, earnedCredits, declaredMinor ? [declaredMinor] : []),
    credits: {
      earned: earnedCredits,
      inProgress: sum('in-progress'),
      planned: sum('planned'),
      required: curriculum.degree.min_total_credits ?? 121,
    },
    specializationGpas,
    sharedCourses: [...usedBy].filter(([, n]) => n > 1).map(([code]) => code),
  };
}

// Minors, special programs, and specializations a chat message names ("What would the Psychology minor take?",
// "How do I get into Finance Honors?"), with their full requirements and the student's progress, so the chat can answer
// about programs the student isn't in yet. A general "honors"/"combined degree" question lists every program open to them.
// Minors, specializations/majors, and special programs named in a message ("add the Marketing minor")
export function programsNamedIn(curriculum: Curriculum, text: string, max = 4, kinds?: Program['kind'][]): Program[] {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9&+ ]/g, ' ').replace(/\s+/g, ' ')} `;
  const key = (name: string) =>
    name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/\b(minor|program|specialization|track)\b/g, ' ').replace(/[^a-z0-9&+ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const pool = [...curriculum.availableSpecialPrograms, ...curriculum.minors, ...curriculum.specializations].filter((p) => !kinds || kinds.includes(p.kind));
  return pool
    .map((p) => ({ p, k: key(p.name) }))
    .filter(({ k }) => k.length >= 4 && t.includes(` ${k} `))
    // "Business Analytics" over "Business" when both match
    .sort((a, b) => b.k.length - a.k.length)
    .filter(({ k }, i, all) => !all.slice(0, i).some((x) => x.k.includes(k)))
    .slice(0, max)
    .map(({ p }) => p);
}

export function describeProgramsMentioned(curriculum: Curriculum, text: string, semesters: Semester[], max = 4): string {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9&+ ]/g, ' ').replace(/\s+/g, ' ')} `;
  const named = programsNamedIn(curriculum, text, max);
  const lines: string[] = [];
  for (const p of named) {
    const kind = p.kind === 'special' ? 'special program' : p.kind === 'minor' ? 'minor' : 'specialization/major';
    lines.push(`${p.name} (${kind}; ${p.catalog}${p.min_gpa ? `; GPA ${p.min_gpa}` : ''}${p.source_url ? `; source ${p.source_url}` : ''})`);
    if (p.notes) lines.push(`  About: ${p.notes}`);
    lines.push(...programLines(checkProgram(p, semesters)).slice(1));
  }
  if (!named.length && /\b(honors|combined|accelerated|dual degree|scholars|research distinction|special program)\b/.test(t)) {
    lines.push('Special programs open to this student (none is on their profile unless listed in the requirements check):');
    for (const p of curriculum.availableSpecialPrograms) lines.push(`- ${p.name}: ${p.notes ?? ''}`.slice(0, 600));
  }
  return lines.join('\n');
}

// Every program the student's plan must complete: degree, specializations/majors, special programs, declared minor.
export const auditPrograms = (audit: DegreeAudit): ProgramProgress[] => [
  audit.degree,
  ...audit.specializations,
  ...audit.specialPrograms,
  ...(audit.minor ? [audit.minor] : []),
];

// Plain-text version for the AI prompts.
// One program's requirement progress as text lines (degree, major, minor, special program).
export function programLines(p: ProgramProgress): string[] {
  const lines: string[] = [];
  lines.push(`${p.program.name}:`);
  for (const g of p.groups) {
    if (g.state === 'manual') {
      lines.push(`  - ${g.group.title}: not tracked automatically (${g.group.notes ?? 'confirm with advisor'})`);
      continue;
    }
    if (g.group.kind === 'ge') {
      const met = g.state !== 'missing';
      const courses = g.items.map((i) => `${i.code}${i.notes ? ` – ${i.notes}` : ''}${i.issue ? ` (${i.issue})` : ''}`).join(', ');
      lines.push(
        `  - ${g.group.title}: ${met ? `${g.state.replace('_', ' ')} (${courses})` : `MISSING${courses ? `; has ${courses}` : ''}`}` +
          (met ? '' : `; ${g.group.notes ? `${g.group.notes} ` : ''}Real courses that count: ${geExamples(g.group.ge_category ?? '').join('; ')}`),
      );
      continue;
    }
    const missing =
      g.group.kind === 'all'
        ? g.items.filter((i) => i.state === 'missing').map((i) => `${courseLabel(g.group.courses.find((c) => c.code === i.code))}${i.issue ? ` (${i.issue})` : ''}`)
        : [];
    const progress =
      g.group.kind === 'choose_credits' ? `${g.creditsCounted}/${g.creditsNeeded} credits` : `${g.coursesCounted}/${g.coursesNeeded} courses`;
    // Long elective lists (some engineering majors list 70+ courses) are trimmed to keep the prompt short
    const MAX_OPTIONS = 25;
    // Pattern-only groups ("any ECON 5000-level course") list real scheduled courses from the course catalog
    const patternOnly = !g.group.courses.length && !!g.group.code_pattern;
    const fromCatalog = patternOnly
      ? choiceAlternatives({ programName: p.program.name, group: g.group, label: g.group.title }, g.items.map((i) => i.takenAs ?? i.code))
          .filter((o) => o.terms.length)
      : [];
    const listed = patternOnly
      ? fromCatalog.slice(0, MAX_OPTIONS).map((o) => `${o.code} ${o.title} (${o.credits ?? '?'} cr, ${o.terms.join('/')})`).join(', ')
      : g.group.courses.slice(0, MAX_OPTIONS).map(courseLabel).join(', ');
    const total = patternOnly ? fromCatalog.length : g.group.courses.length;
    const more = total > MAX_OPTIONS ? `, …and ${total - MAX_OPTIONS} more` : '';
    const options =
      g.group.kind !== 'all' && g.state === 'missing'
        ? `; options: ${listed ? listed + more : ''}${g.group.notes ? `${listed ? '. ' : ''}${g.group.notes}` : ''}`
        : '';
    lines.push(
      `  - ${g.group.title}: ${g.state.replace('_', ' ')} (${progress})${missing.length ? `; still needs ${missing.join(', ')}` : ''}${options}`,
    );
  }
  return lines;
}

export function describeAudit(audit: DegreeAudit): string {
  const lines: string[] = [];
  const program = (p: ProgramProgress) => lines.push(...programLines(p));
  if (audit.entryTerm)
    lines.push(
      `Entered Ohio State: ${termLabel(audit.entryTerm)}. Requirements below are the version for that entering class` +
        ` (${[audit.degree.program, ...audit.specialPrograms.map((p) => p.program)].map((p) => p.catalog).join('; ')}).`,
    );
  for (const n of audit.cohortNotes) lines.push(`Catalog note: ${n}`);
  program(audit.degree);
  if (audit.specializations.length) audit.specializations.forEach(program);
  else if (audit.specializationOptions) lines.push('Specialization: not chosen yet (this degree requires one).');
  if (audit.specializations.length > 1)
    lines.push(`The student has ${audit.specializations.length} specializations (${audit.specializations.map((p) => p.program.name).join(' and ')}); each must be completed.`);
  if (audit.specialPrograms.length) {
    lines.push(
      `Special programs (the student is admitted to these; honors sections count for the regular course, and the program's waivers/substitutions are already applied above):`,
    );
    audit.specialPrograms.forEach(program);
  }
  for (const w of audit.specialProgramWarnings) lines.push(`Special program warning: ${w}`);
  if (audit.minor) {
    lines.push(
      `Declared minor (on the student's profile/advising report; plans must finish it too, C- or better in each course). ${audit.minor.program.notes ?? ''}`,
    );
    program(audit.minor);
  }
  if (audit.sharedCourses.length)
    lines.push(`Courses counted toward more than one specialization (confirm double-counting with an advisor): ${audit.sharedCourses.join(', ')}.`);
  const c = audit.credits;
  lines.push(`Credits: ${c.earned} earned, ${c.inProgress} in progress, ${c.planned} planned, ${c.required} required.`);
  for (const g of audit.specializationGpas) lines.push(`${g.name} GPA so far: ${g.gpa} (2.00 required).`);
  for (const w of audit.prereqWarnings) lines.push(`Prerequisite warning: ${w.code} (${w.term}) needs ${w.missing.join('; ')} first.`);
  for (const w of audit.scheduleWarnings) lines.push(`${w.blocking ? 'Scheduling problem' : 'Advisor note'}: ${w.message}`);
  return lines.join('\n');
}

// "BUSFIN 4201 (1.5 cr, Spring only)" for the AI prompts
function courseLabel(c: RequirementCourse | undefined): string {
  if (!c) return '';
  const offered = c.offered_terms ?? [];
  const when = offered.includes('None') ? ', not on the current schedule' : offered.length ? `, ${offered.join('/')} only` : '';
  const standing = c.min_standing ? `, ${STANDING_NAMES[c.min_standing] ?? `${c.min_standing}+ hours`} standing` : '';
  return `${c.code} ${c.title} (${c.credits ?? '?'} cr${when}${standing})`;
}

// Requirements a plan still leaves unmet, worded as instructions for fixing the plan.
export function planGaps(audit: DegreeAudit): string[] {
  const gaps: string[] = [];
  for (const p of auditPrograms(audit)) {
    for (const g of p.groups) {
      if (g.state !== 'missing') continue;
      const where = `${p.program.name} – ${g.group.title}`;
      // Prefer options on the current schedule
      const scheduled = g.group.courses.filter((c) => !c.offered_terms?.includes('None'));
      const pool = scheduled.length ? scheduled : g.group.courses;
      const choices = pool.slice(0, 15).map(courseLabel).join(', ') + (pool.length > 15 ? `, or ${pool.length - 15} other approved courses` : '');
      if (g.group.kind === 'ge') {
        const has = g.items.map((i) => `${i.code}: ${i.issue}`).join('; ');
        gaps.push(`${where}: add a real GE course in this category${has ? ` (${has})` : ''}, e.g. ${geExamples(g.group.ge_category ?? '', 4).join('; ')}`);
      } else if (g.group.kind === 'all') {
        // Courses not on the current schedule are left to the advisor rather than forced into a term
        const missing = g.items
          .filter((i) => i.state === 'missing')
          .map((i) => g.group.courses.find((c) => c.code === i.code))
          .filter((c) => !c?.offered_terms?.includes('None'))
          .map(courseLabel);
        if (missing.length) gaps.push(`${where}: add ${missing.join(', ')}`);
      } else if (g.group.kind === 'choose_courses') {
        gaps.push(`${where}: add ${(g.coursesNeeded ?? 1) - g.coursesCounted} more of ${choices}`);
      } else if (g.group.kind === 'choose_credits') {
        const short = (g.creditsNeeded ?? 0) - g.creditsCounted;
        gaps.push(`${where}: add ${short} more credit hours from ${choices || g.group.notes || ''}`);
      }
    }
  }
  // Only planned classes can move; a current class missing a prerequisite is for the student and advisor, not the planner
  for (const w of audit.prereqWarnings)
    if (w.planned) gaps.push(`Move ${w.code} after ${w.missing.join(' and ')} (prerequisites must be in an earlier term)`);
  for (const w of audit.scheduleWarnings) if (w.blocking) gaps.push(w.message);
  const c = audit.credits;
  const total = c.earned + c.inProgress + c.planned;
  if (total < c.required) gaps.push(`Total is ${total} credit hours; add ${c.required - total} more to reach ${c.required} (electives or GE courses)`);
  return gaps;
}

// Unmet requirements the student could take online in a summer (offered fully online in the
// latest published summer), so the planner can fill online-only summers with real classes.
export function summerOnlineOptions(audit: DegreeAudit, plan: Semester[], max = 40): string[] {
  const inPlan = new Set(plan.flatMap((s) => s.courses.map((c) => norm(c.code))));
  const out: string[] = [];
  for (const p of auditPrograms(audit)) {
    for (const g of p.groups) {
      if (g.state === 'done' || g.state === 'manual') continue;
      if (g.group.kind === 'ge') {
        const cats = g.group.ge_category === 'theme-other' ? OTHER_THEMES : [g.group.ge_category ?? ''];
        const picks = Object.entries(GE_COURSES)
          .filter(([code, e]) => e.categories.some((x) => cats.includes(x)) && (e.credits ?? 0) >= 3 && !inPlan.has(code) && onlineInSummer(code))
          .slice(0, 4)
          .map(([code, e]) => `${code} ${e.title} (${e.credits} cr)`);
        if (picks.length) out.push(`${g.group.title}: ${picks.join(', ')}`);
        continue;
      }
      const picks = g.group.courses.filter((c) => !inPlan.has(norm(c.code)) && onlineInSummer(c.code)).map(courseLabel);
      if (picks.length) out.push(`${p.program.name} – ${g.group.title}: ${picks.join(', ')}`);
    }
  }
  return out.slice(0, max);
}

// ---------- GE alternatives (the plan's GE swap menu) ----------

export interface GeSlot {
  category: string; // GE category id, e.g. 'arts' or 'theme-health'
  label: string; // e.g. 'Literary, Visual & Performing Arts' or 'Health & Well-being Theme'
  minCredits: number; // an alternative needs at least this many credits to fill the same spot
}

export interface GeOption {
  code: string;
  title: string;
  credits: number | null;
  terms: string[]; // e.g. ['Autumn 2026', 'Spring 2027']
  group?: string; // for an ELECTIVE slot: the requirement this option would fill, e.g. 'Finance: Electives (9 credit hours)'
}

// The GE requirement a planned course fills, from the degree check (falling back to its GEN tags).
// Courses that also count toward a major or business-foundation requirement get null: swapping
// them would break that requirement.
export function geSlotFor(audit: DegreeAudit | null, code: string, credits: number): GeSlot | null {
  const c = norm(code);
  const programs = audit ? [audit.degree, ...audit.specializations] : [];
  const nonGe = programs.some((p) =>
    p.groups.some((g) => g.group.kind !== 'ge' && g.items.some((i) => norm(i.takenAs ?? i.code) === c || norm(i.code) === c)),
  );
  if (nonGe) return null;
  const tags = geCategories(code);
  let category: string | undefined;
  let groupMin: number | null = null;
  for (const p of programs)
    for (const g of p.groups) {
      if (g.group.kind !== 'ge' || !g.items.some((i) => norm(i.takenAs ?? i.code) === c)) continue;
      category = g.group.ge_category === 'theme-other' ? tags.find((t) => OTHER_THEMES.includes(t)) : g.group.ge_category ?? undefined;
      groupMin = g.group.min_credits;
    }
  category ??= tags[0];
  if (!category || !GE_NAMES[category]) return null;
  const isTheme = category.startsWith('theme-');
  return {
    category,
    label: isTheme ? `${GE_NAMES[category]} Theme` : GE_NAMES[category],
    // A Theme is one 4-credit course or two 3-credit ones, so match what this course does
    minCredits: isTheme ? (credits >= 4 ? 4 : 3) : Math.min(groupMin ?? 3, credits || 3),
  };
}

// Every GE course that fills the same requirement, offered on the current schedule first.
export function geAlternatives(slot: GeSlot, exclude: string[]): GeOption[] {
  const skip = new Set(exclude.map(norm));
  return Object.entries(GE_COURSES)
    .filter(([code, e]) => e.categories.includes(slot.category) && (e.credits ?? 0) >= slot.minCredits && !skip.has(code))
    .map(([code, e]) => ({ code, title: officialTitle(code) ?? e.title, credits: e.credits, terms: e.terms }))
    .sort((a, b) => b.terms.length - a.terms.length || a.code.localeCompare(b.code, undefined, { numeric: true }));
}

// ---------- Major / specialization alternatives (the plan's "pick from a list" menus) ----------
// Requirement groups are either required courses (kind 'all') or a choice: "choose N from this list" / "N credit hours
// from this list or any course matching a pattern" (e.g. any ECON 3000+). For a planned course that fills a choice, the
// plan offers every other course that fills the same choice: the group's own list, plus every scheduled course in
// src/data/courseCatalog.json (OSU Class Search) that matches the group's pattern.

const CATALOG = courseCatalog as unknown as Record<string, [number | null, string]>;

export interface ChoiceSlot {
  programName: string; // e.g. 'Economics' or 'Finance'
  group: RequirementGroup;
  label: string; // e.g. 'Economics: ECON 5000-level electives (2 courses, 6 hours)'
}

// The major/specialization/special-program choice a planned course fills, from the degree check. Null when it fills
// nothing there (a GE course, an elective) or a required ('all') course, which has no alternatives.
export function choiceSlotFor(audit: DegreeAudit | null, code: string): ChoiceSlot | null {
  if (!audit) return null;
  const c = norm(code);
  for (const p of [...audit.specializations, ...audit.specialPrograms, ...(audit.minor ? [audit.minor] : []), audit.degree]) {
    for (const g of p.groups) {
      if (g.group.kind !== 'choose_courses' && g.group.kind !== 'choose_credits') continue;
      if (!g.items.some((i) => norm(i.takenAs ?? i.code) === c)) continue;
      return { programName: p.program.name, group: g.group, label: `${p.program.name}: ${g.group.title}` };
    }
  }
  return null;
}

// An ELECTIVE placeholder in the plan: any elective for the student's major/specializations, minor, or special programs.
export interface ElectiveSlot {
  label: string;
  electives: true;
}

// Every elective that would fill one of the student's major/minor choice requirements, unfinished requirements first
// (each option says which requirement it fills). Required ('all') courses and GE categories aren't electives.
export function electiveOptions(audit: DegreeAudit | null, exclude: string[]): GeOption[] {
  if (!audit) return [];
  const programs = [...audit.specializations, ...(audit.minor ? [audit.minor] : []), ...audit.specialPrograms, audit.degree];
  const groups = programs.flatMap((p) =>
    p.groups
      .filter((g) => g.group.kind === 'choose_courses' || g.group.kind === 'choose_credits')
      .map((g) => ({ p, g, open: g.state === 'missing' || g.state === 'planned' || g.state === 'in_progress' })),
  );
  const seen = new Set<string>();
  const out: GeOption[] = [];
  for (const { p, g } of [...groups.filter((x) => x.open), ...groups.filter((x) => !x.open)]) {
    const slot: ChoiceSlot = { programName: p.program.name, group: g.group, label: `${p.program.name}: ${g.group.title}` };
    for (const o of choiceAlternatives(slot, exclude).slice(0, 80)) {
      if (seen.has(o.code)) continue;
      seen.add(o.code);
      out.push({ ...o, group: g.state === 'done' ? `${slot.label} (already complete)` : slot.label });
    }
  }
  return out;
}

// The program a planned course is required for ('all' group), for the plan's "Required" tag.
export function requiredFor(audit: DegreeAudit | null, code: string): string | null {
  if (!audit) return null;
  const c = norm(code);
  for (const p of [...audit.specializations, ...audit.specialPrograms, ...(audit.minor ? [audit.minor] : []), audit.degree])
    for (const g of p.groups)
      if (g.group.kind === 'all' && g.items.some((i) => i.state !== 'missing' && norm(i.takenAs ?? i.code) === c)) return p.program.name;
  return null;
}

const seasonsOf = (offered: string[] | undefined): string[] =>
  !offered || !offered.length ? ['Autumn', 'Spring'] : offered.includes('None') ? [] : offered;

// Every course that fills the same choice, scheduled ones first (the menu then puts the term's season first).
export function choiceAlternatives(slot: ChoiceSlot, exclude: string[]): GeOption[] {
  const skip = new Set([...exclude, ...slot.group.exclude_codes].map(norm));
  const seen = new Set<string>();
  const out: GeOption[] = [];
  const add = (code: string, title: string | null, credits: number | null, terms: string[]) => {
    const c = norm(code);
    if (seen.has(c) || skip.has(c) || c === 'ELECTIVE') return;
    seen.add(c);
    out.push({ code: c, title: officialTitle(c) ?? title ?? c, credits, terms });
  };
  for (const r of slot.group.courses) {
    const cat = CATALOG[norm(r.code)];
    const terms = cat ? [...(cat[1].includes('A') ? ['Autumn'] : []), ...(cat[1].includes('S') ? ['Spring'] : [])] : seasonsOf(r.offered_terms);
    add(r.code, r.title === 'Listed on the advising sheet' ? null : r.title, r.credits ?? cat?.[0] ?? null, terms);
  }
  if (slot.group.code_pattern) {
    const pattern = new RegExp(slot.group.code_pattern, 'i');
    for (const [code, [credits, seasons]] of Object.entries(CATALOG)) {
      if (!pattern.test(code)) continue;
      // Individual studies, research, internships and group studies need a department's OK, so they're not suggested
      if (/ (\d)19[1-4]|499[89]/.test(code)) continue;
      add(code, null, credits, [...(seasons.includes('A') ? ['Autumn'] : []), ...(seasons.includes('S') ? ['Spring'] : [])]);
    }
  }
  const scheduled = (o: GeOption) => (o.terms.length ? 0 : 1);
  return out.sort((a, b) => scheduled(a) - scheduled(b));
}

// ---------- Filling open major/minor requirements in a built plan ----------
// The AI planner sometimes leaves a major, minor or special-program requirement short (e.g. the International Business
// minor's electives) or uses generic ELECTIVE placeholders instead. After each build, every requirement group still
// missing is filled with real courses: required courses first, then options from the group's list (or its pattern),
// offered in that term's season, with prerequisites in order. An ELECTIVE placeholder is replaced before a term gets an
// extra class. The courses it adds then show the plan's "See alternatives" dropdown like any other choice.

export interface FilledCourse {
  code: string;
  term: string;
  requirement: string; // e.g. 'International Business: Electives (6 credit hours)'
}

const progressOf = (g: GroupProgress) => g.coursesCounted + g.creditsCounted + g.items.filter((i) => i.state !== 'missing').length;

export function fillOpenRequirements(
  curriculum: Curriculum,
  specializationIds: string[],
  plan: Semester[],
  earnedCredits: number,
  minorName: string | null | undefined,
  allowedTermIds: Set<string>,
): { plan: Semester[]; added: FilledCourse[] } {
  let semesters = plan.map((s) => ({ ...s, courses: [...s.courses] }));
  const added: FilledCourse[] = [];
  const tried = new Set<string>();
  const audit = () => auditDegree(curriculum, specializationIds, semesters, earnedCredits, minorName);
  const loadOf = (s: Semester) => s.courses.reduce((n, c) => n + (Number(c.credits) || 0), 0);
  const openTerms = () => semesters.filter((s) => s.status === 'planned' && allowedTermIds.has(s.id));

  // Put `course` in a planned term where the prerequisites and season check out: an ELECTIVE placeholder first, else
  // an Autumn/Spring term with room. Required courses go as early as possible (later classes often need them first);
  // electives as late as possible (most are upper-level). Returns the term's name, or null.
  const place = (course: Course, seasons: string[], groupId: string, before: number, early: boolean): string | null => {
    const fits = (s: Semester) => seasons.includes(s.name.split(' ')[0]);
    const ordered = () => (early ? openTerms() : openTerms().reverse());
    const slots: { s: Semester; index: number }[] = [
      ...ordered()
        .filter(fits)
        .flatMap((s) => s.courses.map((c, index) => ({ s, index, c })).filter(({ c }) => norm(c.code) === 'ELECTIVE').map(({ s, index }) => ({ s, index }))),
      ...ordered()
        .filter((s) => fits(s) && !/summer/i.test(s.name) && loadOf(s) + course.credits <= 18)
        .map((s) => ({ s, index: -1 })),
    ];
    for (const { s, index } of slots) {
      const before_ = semesters;
      semesters = semesters.map((x) =>
        x.id !== s.id
          ? x
          : { ...x, courses: index >= 0 ? x.courses.map((c, i) => (i === index ? course : c)) : [...x.courses, course] },
      );
      const a = audit();
      const code = norm(course.code);
      const blocked =
        a.prereqWarnings.some((w) => w.planned && norm(w.code) === code && w.term === s.name) ||
        a.scheduleWarnings.some((w) => w.blocking && norm(w.code) === code && w.term === s.name);
      const group = auditPrograms(a).flatMap((p) => p.groups).find((g) => g.group.id === groupId);
      if (!blocked && group && progressOf(group) > before) {
        semesters = semesters.map((x) => (x.id === s.id ? { ...x, totalCredits: loadOf(x) } : x));
        return s.name;
      }
      semesters = before_;
    }
    return null;
  };

  for (let guard = 0; guard < 60 && added.length < 24; guard++) {
    const a = audit();
    const inPlan = semesters.flatMap((s) => s.courses.map((c) => norm(c.code)));
    let progressed = false;
    // Required courses everywhere first (they're the prerequisites electives build on), then the choices
    const programs = [...a.specializations, ...(a.minor ? [a.minor] : []), ...a.specialPrograms, a.degree];
    const pairs = programs.flatMap((p) => p.groups.map((g) => ({ p, g })));
    const ordered = [...pairs.filter(({ g }) => g.group.kind === 'all'), ...pairs.filter(({ g }) => g.group.kind !== 'all')];
    for (const { p, g } of ordered) {
      const isMinor = p === a.minor;
      if (g.state !== 'missing' || (g.group.kind !== 'all' && g.group.kind !== 'choose_courses' && g.group.kind !== 'choose_credits')) continue;
      const label = `${p.program.name}: ${g.group.title}`;
      const options: GeOption[] =
        g.group.kind === 'all'
          ? g.items
              .filter((i) => i.state === 'missing')
              .map((i) => g.group.courses.find((c) => c.code === i.code))
              .filter((c): c is RequirementCourse => !!c && !c.offered_terms?.includes('None'))
              .map((c) => ({ code: norm(c.code), title: officialTitle(c.code) ?? c.title, credits: c.credits ?? CATALOG[norm(c.code)]?.[0] ?? null, terms: seasonsOf(c.offered_terms) }))
          : choiceAlternatives({ programName: p.program.name, group: g.group, label }, inPlan)
              // Lower-level options first: fewer prerequisites to line up
              .sort((x, y) => (x.terms.length ? 0 : 1) - (y.terms.length ? 0 : 1) || (Number(x.code.match(/\d{4}/)?.[0]) || 0) - (Number(y.code.match(/\d{4}/)?.[0]) || 0));
      for (const o of options) {
        const key = `${g.group.id}|${o.code}`;
        if (tried.has(key) || !o.terms.length || !o.credits || inPlan.includes(o.code)) continue;
        tried.add(key);
        const course: Course = {
          code: o.code,
          name: o.title,
          credits: o.credits,
          type: g.group.kind === 'all' ? (isMinor ? 'Minor Core' : 'Major Core') : isMinor ? 'Minor Elective' : 'Major Specialization',
          difficulty: 3,
          prereqMet: true,
          notes: `Fills ${label}`,
        };
        // Required intro courses go early; a required 4000-level course (a capstone, GE reflection) goes late
        const early = g.group.kind === 'all' && (Number(o.code.match(/\d{4}/)?.[0]) || 0) < 4000;
        const term = place(course, o.terms, g.group.id, progressOf(g), early);
        if (term) {
          added.push({ code: o.code, term, requirement: label });
          progressed = true;
          break;
        }
      }
      if (progressed) break;
    }
    if (!progressed) break;
  }
  return { plan: semesters, added };
}

// ---------- What-if: adding a minor ----------

export interface MinorAudit {
  progress: ProgramProgress;
  eligible: boolean;
  ineligibleReason: string | null;
  creditsCounted: number; // toward the minor from classes taken, in progress, or planned
  creditsDone: number;
  creditsRequired: number;
  overlapCodes: string[]; // minor courses that also count toward the degree or specialization
  overlapCredits: number;
  overlapTooHigh: boolean; // Ohio State: at least 12 credit hours must be distinct from the major
}

// Why a student can't add this minor (their degree or a specialization is excluded), or null if they can
export function minorBlockReason(minor: Program, degree: Program | undefined, specializationIds: string[]): string | null {
  const excluded = minor.excluded_programs;
  const degreeId = degree?.id ?? DEFAULT_DEGREE_ID;
  if (excluded.includes(degreeId)) {
    return degreeId === DEFAULT_DEGREE_ID
      ? 'This minor is for non-business majors, so Fisher BSBA students can’t add it.'
      : `Students in the ${degree?.name ?? 'your degree'} program can’t add this minor.`;
  }
  if (specializationIds.some((id) => excluded.includes(id))) return 'A minor must be in a different subject than your major or specialization.';
  return null;
}

export function auditMinor(minor: Program, specializationIds: string[], semesters: Semester[], degreeAudit: DegreeAudit | null): MinorAudit {
  const progress = checkProgram(minor, semesters);
  const ineligibleReason = minorBlockReason(minor, degreeAudit?.degree.program, specializationIds);
  const eligible = !ineligibleReason;

  // Courses the student's major requirements already use
  const majorCodes = new Set<string>();
  for (const p of [degreeAudit?.degree, ...(degreeAudit?.specializations ?? [])]) {
    for (const g of p?.groups ?? []) for (const i of g.items) if (i.state !== 'missing') majorCodes.add(norm(i.takenAs ?? i.code));
  }

  let creditsCounted = 0;
  let creditsDone = 0;
  let overlapCredits = 0;
  const overlapCodes: string[] = [];
  for (const g of progress.groups) {
    for (const i of g.items) {
      if (i.state === 'missing') continue;
      const cr = Number(i.credits) || 0;
      creditsCounted += cr;
      if (i.state === 'done') creditsDone += cr;
      if (majorCodes.has(norm(i.takenAs ?? i.code))) {
        overlapCredits += cr;
        overlapCodes.push(i.takenAs ?? i.code);
      }
    }
  }
  const creditsRequired = minor.min_total_credits ?? 15;
  return {
    progress,
    eligible,
    ineligibleReason,
    creditsCounted,
    creditsDone,
    creditsRequired,
    overlapCodes,
    overlapCredits,
    overlapTooHigh: creditsRequired - overlapCredits < 12,
  };
}

// ---------- Facts about one course, for the chat's big-decision cards ----------

// The requirement entry for a course in the student's programs (exact code first, then an honors/section match).
export function catalogCourse(curriculum: Curriculum | null, code: string): RequirementCourse | null {
  if (!curriculum) return null;
  const all = [...requiredPrograms(curriculum), ...curriculum.minors].flatMap((p) => p.groups.flatMap((g) => g.courses));
  return all.find((c) => norm(c.code) === norm(code)) ?? all.find((c) => codeMatches(c.code, code)) ?? null;
}

// Courses in the student's programs that list `code` as a prerequisite (e.g. ACCTMIS 2300 for ACCTMIS 2200).
export function coursesRequiring(curriculum: Curriculum | null, code: string): string[] {
  if (!curriculum) return [];
  const target = baseCode(code);
  const out = new Set<string>();
  for (const p of requiredPrograms(curriculum))
    for (const g of p.groups)
      for (const c of g.courses) {
        const clauses = c.prerequisites ? parsePrereqs(c.prerequisites) : null;
        if (clauses?.some((cl) => cl.codes.some((x) => baseCode(x) === target))) out.add(c.code);
      }
  return [...out];
}

// The requirements a course is counting toward right now, e.g. "Business Foundation (BSBA)".
export function requirementsUsing(audit: DegreeAudit | null, code: string): string[] {
  if (!audit) return [];
  const c = norm(code);
  return auditPrograms(audit).flatMap((p) =>
    p.groups
      .filter((g) => g.items.some((i) => i.state !== 'missing' && (norm(i.takenAs ?? '') === c || (norm(i.code) === c && !i.takenAs))))
      // "Business Foundation (BSBA)" rather than repeating the degree's full name
      .map((g) => `${g.group.title} (${p.program.kind === 'degree' ? /\(([^)]+)\)$/.exec(p.program.name)?.[1] ?? p.program.name : p.program.name})`),
  );
}
