// Server-only: admission requirements for programs students apply into (BSN, SHRS majors, Dental Hygiene) and the
// graduate/professional programs pre-health students ask about (MD, PharmD, DDS, DNP, MPH, OTD, DPT...), from Supabase
// (`admission_programs`, `admission_requirements`; seeded by scripts/health_requirements.py). The chat gets the programs a
// question names, each requirement checked against the student's own classes, plus the BuckAI curriculum of an
// undergraduate major in another college (which the browser's requirements text doesn't include).
import type { SupabaseClient } from '@supabase/supabase-js';

export interface AdmissionRequirement {
  admission_id: string;
  category: 'course' | 'gpa' | 'test' | 'experience' | 'application' | 'other';
  requirement: string;
  osu_courses: string[]; // any one satisfies it; 'A+B' = both
  min_grade: string | null;
  required: boolean;
  timing: string | null;
  notes: string | null;
}

export interface AdmissionProgram {
  id: string;
  name: string;
  college: string;
  level: 'undergraduate' | 'graduate' | 'professional';
  credential: string | null;
  program_id: string | null;
  aliases: string[];
  admission_type: string | null;
  min_gpa: number | null;
  min_science_gpa: number | null;
  admitted_profile: string | null;
  prerequisite_grade: string | null;
  tests: string | null;
  experience: string | null;
  deadlines: string | null;
  application: string | null;
  program_length: string | null;
  notes: string | null;
  source_url: string;
  requirements: AdmissionRequirement[];
}

export interface StudentCourse {
  code: string;
  grade?: string | null;
  status: 'completed' | 'in-progress' | 'planned';
}

const CACHE_MS = 10 * 60_000;
let cache: { at: number; programs: AdmissionProgram[] } | null = null;

export async function loadAdmissions(db: SupabaseClient): Promise<AdmissionProgram[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.programs;
  const [programs, reqs] = await Promise.all([
    db.from('admission_programs').select('*').order('sort_order'),
    db.from('admission_requirements').select('*').order('admission_id').order('sort_order').range(0, 1999),
  ]);
  if (programs.error || reqs.error) throw programs.error ?? reqs.error;
  const byProgram = new Map<string, AdmissionRequirement[]>();
  for (const r of reqs.data ?? []) byProgram.set(r.admission_id, [...(byProgram.get(r.admission_id) ?? []), r]);
  const list = (programs.data ?? []).map((p: any) => ({
    ...p,
    min_gpa: p.min_gpa == null ? null : Number(p.min_gpa),
    min_science_gpa: p.min_science_gpa == null ? null : Number(p.min_science_gpa),
    requirements: byProgram.get(p.id) ?? [],
  })) as AdmissionProgram[];
  cache = { at: Date.now(), programs: list };
  return list;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Questions about health careers in general ("what pre-health programs are there?") get the whole list
export const HEALTH_QUESTION =
  /\bpre-?(health|med|dental|pharmacy|pa|pt|ot|nursing)\b|\bhealth (professions?|careers?|programs?|sciences?)\b|\b(professional|graduate|med|medical|dental|pharmacy|nursing) school\b|\bnursing\b|\bclinical (hours|experience)\b|\bshadowing\b|\bmcat\b|\bdat\b/i;

// Programs whose name or alias the text uses ("what do I need to apply to the BSN?", "prereqs for the MD?")
export function matchAdmissions(programs: AdmissionProgram[], text: string, max = 4): AdmissionProgram[] {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9.+/ -]/g, ' ').replace(/\s+/g, ' ')} `;
  const scored = programs
    .map((p) => {
      // Undergraduate pathways share a credential (BSN), so only graduate/professional credentials (MD, DDS) are keys
      const credential = p.credential && p.level !== 'undergraduate' ? [p.credential.toLowerCase()] : [];
      const keys = [p.name.toLowerCase().replace(/\(.*?\)/g, '').trim(), ...credential, ...p.aliases];
      const hits = keys.filter((k) => k.length >= 2 && new RegExp(`(^|[^a-z0-9])${escape(k.toLowerCase())}($|[^a-z0-9])`).test(t));
      return { p, score: hits.reduce((n, k) => Math.max(n, k.length), 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((x) => x.p);
}

const GRADE_ORDER = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'E'];
const meets = (grade: string | null | undefined, min: string | null) => {
  if (!min || !grade) return true;
  const g = GRADE_ORDER.indexOf(grade.toUpperCase());
  const m = GRADE_ORDER.indexOf(min.toUpperCase());
  return g < 0 || m < 0 || g <= m;
};
const norm = (c: string) => c.toUpperCase().replace(/\s+/g, ' ').trim();
// 'MICRBIO 4000.01' is satisfied by MICRBIO 4000.01/4000.01H; 'ANATOMY 3300' also by 3300.01; 'BIOLOGY 1113' by 1113H
const same = (want: string, have: string) => {
  const w = norm(want);
  const h = norm(have);
  return h === w || h === `${w}H` || (!w.includes('.') && h.startsWith(`${w}.`)) || h.replace(/H$/, '') === w.replace(/H$/, '');
};

// How one course requirement stands against the student's classes: "done (CHEM 1210 B)", "in progress", "planned",
// "partly" (one course of a required pair), or missing
function courseStatus(r: AdmissionRequirement, courses: StudentCourse[]): string {
  const options = r.osu_courses.map((o) => o.split('+'));
  const label = (cs: StudentCourse[]) => cs.map((c) => `${c.code}${c.grade ? ` ${c.grade}` : ''}${c.status === 'completed' ? '' : ` (${c.status})`}`).join(' + ');
  let best: string | null = null;
  let partial: string | null = null;
  for (const parts of options) {
    const found = parts.map((p) => courses.find((c) => same(p, c.code)));
    const have = found.filter((f): f is StudentCourse => !!f);
    const low = have.find((c) => c.status === 'completed' && !meets(c.grade, r.min_grade));
    if (low) return `TAKEN BUT GRADE TOO LOW (${low.code} ${low.grade}; needs ${r.min_grade} or higher)`;
    if (have.length < parts.length) {
      if (have.length) partial ??= `partly: has ${label(have)}; still needs ${parts.filter((_, i) => !found[i]).join(' + ')}`;
      continue;
    }
    if (have.every((c) => c.status === 'completed')) return `done (${label(have)})`;
    best ??= have.some((c) => c.status === 'planned') ? `planned (${label(have)})` : `in progress (${label(have)})`;
  }
  return best ?? partial ?? "not on the student's record yet";
}

export function describeAdmission(p: AdmissionProgram, courses: StudentCourse[] | null): string {
  const lines = [
    `${p.name} — ${p.college}; ${p.level}${p.credential ? `, ${p.credential}` : ''} (source: ${p.source_url})`,
    p.admission_type && `  How admission works: ${p.admission_type}`,
    p.min_gpa != null && `  Minimum GPA: ${p.min_gpa.toFixed(2)}${p.min_science_gpa != null ? `; science GPA ${p.min_science_gpa.toFixed(2)}` : ''}`,
    p.admitted_profile && `  Recent admits: ${p.admitted_profile}`,
    p.prerequisite_grade && `  Prerequisite grades: ${p.prerequisite_grade} or higher`,
    p.tests && `  Tests: ${p.tests}`,
    p.experience && `  Experience: ${p.experience}`,
    p.deadlines && `  Deadlines: ${p.deadlines}`,
    p.application && `  How to apply: ${p.application}`,
    p.program_length && `  Length: ${p.program_length}`,
    p.notes && `  Notes: ${p.notes}`,
    '  Requirements:',
  ].filter(Boolean) as string[];
  for (const r of p.requirements) {
    const opts = r.osu_courses.length ? ` [Ohio State: ${r.osu_courses.join(' or ').replace(/\+/g, ' + ')}]` : '';
    const grade = r.min_grade ? ` (grade ${r.min_grade} or higher)` : '';
    const status = r.category === 'course' && courses ? ` → ${courseStatus(r, courses)}` : '';
    lines.push(
      `  - ${r.required ? '' : '(recommended) '}${r.requirement}${grade}${opts}${r.timing ? ` (${r.timing})` : ''}${r.notes ? `; ${r.notes}` : ''}${status}`,
    );
  }
  return lines.join('\n');
}

// The BuckAI curriculum of undergraduate majors in the matched programs (degree + tracks), compactly, so a student in
// another college can ask "what classes are in the Respiratory Therapy major?"
export async function describeCurricula(db: SupabaseClient, programIds: string[]): Promise<string> {
  if (!programIds.length) return '';
  const { data: progs } = await db
    .from('programs')
    .select('id, name, kind, parent_id, catalog, min_total_credits, notes, source_url')
    .or(`id.in.(${programIds.join(',')}),parent_id.in.(${programIds.join(',')})`)
    .is('version_of', null);
  if (!progs?.length) return '';
  const { data: groups } = await db
    .from('requirement_groups')
    .select('id, program_id, title, kind, min_courses, min_credits, notes, sort_order')
    .in('program_id', progs.map((p) => p.id))
    .neq('kind', 'ge')
    .order('sort_order');
  const groupIds = (groups ?? []).filter((g) => !/-civic$|-ge-(launch|reflection)$/.test(g.id)).map((g) => g.id);
  const { data: courses } = groupIds.length
    ? await db.from('requirement_courses').select('group_id, code, alternates, min_grade').in('group_id', groupIds).order('sort_order').range(0, 1999)
    : { data: [] as any[] };
  const lines: string[] = [];
  for (const p of progs.sort((a, b) => (a.kind === 'degree' ? -1 : 1) - (b.kind === 'degree' ? -1 : 1))) {
    lines.push(`${p.kind === 'degree' ? 'Degree' : 'Track'}: ${p.name} (${p.catalog}${p.min_total_credits ? `; ${p.min_total_credits} credit hours` : ''})`);
    for (const g of (groups ?? []).filter((x) => x.program_id === p.id && groupIds.includes(x.id))) {
      const cs = (courses ?? []).filter((c) => c.group_id === g.id);
      const list = cs.slice(0, 30).map((c) => [c.code, ...(c.alternates ?? []).slice(0, 3)].join('/')).join(', ');
      const n = g.kind === 'choose_courses' ? ` (choose ${g.min_courses})` : g.kind === 'choose_credits' ? ` (${g.min_credits} hours)` : '';
      lines.push(`  - ${g.title}${n}: ${list || g.notes || ''}${cs.length > 30 ? `, …${cs.length - 30} more` : ''}`);
    }
  }
  lines.push('  (Plus the university General Education and Civic Literacy.)');
  return lines.join('\n');
}

// Courses on the student's record (completed, current, planned) from the roadmap the browser sends
export function studentCourses(roadmap: any[] | undefined): StudentCourse[] {
  const out: StudentCourse[] = [];
  for (const t of Array.isArray(roadmap) ? roadmap : [])
    for (const c of Array.isArray(t?.courses) ? t.courses : [])
      if (c?.code && ['completed', 'in-progress', 'planned'].includes(t.status)) out.push({ code: String(c.code), grade: c.grade ?? null, status: t.status });
  return out;
}

// Everything the chat needs for one question: matched programs with per-requirement status, their curricula, and the
// list of all health programs for general pre-health questions.
export async function admissionFacts(db: SupabaseClient, text: string, roadmap: any[] | undefined): Promise<string> {
  const programs = await loadAdmissions(db);
  const matched = matchAdmissions(programs, text);
  const general = HEALTH_QUESTION.test(text);
  if (!matched.length && !general) return '';
  const courses = studentCourses(roadmap);
  const parts: string[] = [];
  if (matched.length) parts.push(matched.map((p) => describeAdmission(p, courses.length ? courses : null)).join('\n\n'));
  const curricula = await describeCurricula(db, [...new Set(matched.map((p) => p.program_id).filter((x): x is string => !!x))]).catch(() => '');
  if (curricula) parts.push(`Degree requirements in BuckAI for these majors:\n${curricula}`);
  if (general || matched.length)
    parts.push(
      `Other admission programs BuckAI has (ask about any by name): ${programs
        .filter((p) => !matched.includes(p))
        .map((p) => `${p.name} (${p.level})`)
        .join('; ')}`,
    );
  return parts.join('\n\n');
}
