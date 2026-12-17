// Specialization/major, minor, and special-program changes asked for in the chat. Pure functions, shared by
// App.tsx and the multi-turn tests (scripts/test-program-change.ts), so the tests run exactly what the app runs.
import { Curriculum, Program, findProgram, minorBlockReason, programsNamedIn } from './requirements';

export interface ProgramChangeRequest {
  specializations?: string[] | null; // the student's full new list of specializations
  minor?: string | null; // a minor's name, "" to remove it
  specialPrograms?: string[] | null; // the student's full new list of special programs (honors, combined degrees...)
}

// "What if I dropped…" is a question, not a decision.
export const isExploring = (textLower: string) => /\b(what if|what would|should i|would it|thinking about|considering)\b/.test(textLower);

// The AI's programChange often repeats fields the student didn't touch: their original major from earlier in the
// chat, "" for the minor, or an empty special-program list. Applied as-is, that undoes an earlier change. Keep a
// field only when the message (or the question it answers, for "yes, do it") is about that kind of program, and
// remove the minor only when they asked to.
export function programChangeFor(
  curriculum: Curriculum | null,
  text: string,
  lastReply: string,
  request: ProgramChangeRequest | null | undefined,
  current?: ProgramState,
): ProgramChangeRequest | null {
  if (!request || typeof request !== 'object') return null;
  // A bare "yes, do it" confirms the change BuckAI just offered, so that reply says what it's about
  const confirming = /^\s*(yes|yeah|yep|yup|sure|ok(ay)?|do it|please|go ahead|sounds good|that works|perfect|correct)\b/i.test(text) && text.trim().length < 60;
  const context = confirming ? `${text}\n${lastReply}` : text;
  const lower = context.toLowerCase();
  const named = curriculum ? (['specialization', 'minor', 'special'] as const).flatMap((k) => programsNamedIn(curriculum, context, 8, [k])) : [];
  // "Marketing minor" also names the Marketing specialization; it only counts as the minor
  const key = (name: string) => name.toLowerCase().replace(/\(.*?\)/g, '').replace(/\bminor\b/g, '').trim();
  const minorKeys = named.filter((p) => p.kind === 'minor').map((p) => key(p.name));
  const mentions = (kind: Program['kind']) =>
    named.some((p) => p.kind === kind && !(kind === 'specialization' && minorKeys.includes(key(p.name)) && /\bminor/.test(lower)));
  const out: ProgramChangeRequest = {};
  // "switch me to finanace" (misspelled, no "specialization"): a switch whose message names every program asked for,
  // typos allowed. "Change my schedule" or "switch BUSFIN 4210 to fall" names none, so a stale major can't slip in.
  const words = lower.split(/[^a-z]+/).filter((w) => w.length >= 4);
  const namesIt = (name: string) =>
    name
      .toLowerCase()
      .replace(/\(.*?\)/g, ' ')
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 4 && !['management', 'program', 'track'].includes(w))
      .some((w) => words.some((x) => near(x, w)));
  const plainSwitch =
    /\b(switch|change|swap|transfer|move)\b/.test(lower) &&
    !/\b(minor|honors|program|scholars)\b/.test(lower) &&
    Array.isArray(request.specializations) &&
    request.specializations.length > 0 &&
    request.specializations.every((n) => namesIt(String(n)));
  if (Array.isArray(request.specializations) && (/\b(specializ|major|concentration|track)/.test(lower) || mentions('specialization') || plainSwitch))
    out.specializations = request.specializations;
  if (typeof request.minor === 'string') {
    const removing = /\b(drop|remove|stop|quit|cancel|undeclare|get rid of|no longer|don'?t want|without)\b/.test(lower);
    if (request.minor.trim() ? /\bminor/.test(lower) || mentions('minor') : removing && /\bminor/.test(lower)) out.minor = request.minor;
  }
  if (
    Array.isArray(request.specialPrograms) &&
    (/\b(honors|scholars|combined|accelerated|dual degree|research distinction|special program|bs\/ms|ba\/ma|pre-?health)\b/.test(lower) || mentions('special'))
  )
    out.specialPrograms = request.specialPrograms;
  // "Add Real Estate too", "join the Honors Leadership Program": the AI sometimes sends only the new program instead of
  // the full list. Unless the student asked to leave, switch, or drop something, a change only adds programs.
  if (curriculum && current) {
    const adding = /\b(add|adding|also|too|second|double|another|as well|plus|both|join|joining|in addition)\b/.test(lower);
    const keepAll = (names: string[], list: Program[], currentIds: string[], leaving: RegExp) => {
      if (!adding || leaving.test(lower)) return names;
      const ids = names.map((n) => findProgram(list, String(n))?.id);
      const missing = currentIds.filter((id) => !ids.includes(id)).map((id) => list.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
      return [...missing, ...names];
    };
    if (out.specializations?.length)
      out.specializations = keepAll(
        out.specializations,
        curriculum.specializations,
        current.specIds,
        /\b(drop|remove|switch|change|instead|only|replace|swap|leave|quit|stop|no longer|out of|rather|move|make)\b/,
      );
    if (out.specialPrograms?.length)
      out.specialPrograms = keepAll(
        out.specialPrograms,
        curriculum.availableSpecialPrograms,
        current.specialIds,
        /\b(drop|remove|leave|leaving|quit|stop|withdraw|out of|no longer|instead|replace|swap|switch|only)\b/,
      );
  }
  return Object.keys(out).length ? out : null;
}

// "Add the Marketing minor to my plan": a plan request that names one minor to add also declares it in BuckAI,
// or the next rebuild (which plans only declared programs) would take its classes back out.
export function minorAddedIn(curriculum: Curriculum | null, currentMinor: string, text: string): ProgramChangeRequest | null {
  const lower = text.toLowerCase();
  if (!curriculum || isExploring(lower) || !/\b(add|adding|declare|pick up|picking up|take on|start|switch|change)\b/.test(lower)) return null;
  const minors = programsNamedIn(curriculum, text, 8, ['minor']);
  if (minors.length !== 1 || !/\bminor/.test(lower)) return null;
  const current = currentMinor ? findProgram(curriculum.minors, currentMinor) : undefined;
  return current === minors[0] ? null : { minor: minors[0].name };
}

export interface ProgramState {
  specIds: string[];
  minor: string; // the minor's name, '' for none
  specialIds: string[];
}

export type ResolvedChange =
  | { ok: false; reason: 'no_specialization' | 'unmatched' | 'blocked' | 'same'; names?: string[]; minor?: Program; why?: string }
  | (ProgramState & { ok: true; sameSpecials: boolean });

// Turns a change request into the student's new programs, or why it can't be made
export function resolveProgramChange(curriculum: Curriculum, current: ProgramState, request: ProgramChangeRequest): ResolvedChange {
  let specIds = current.specIds;
  const unmatched: string[] = [];
  // Degrees with specializations (every Fisher BSBA, and Engineering majors like ECE) need at least one
  if (Array.isArray(request.specializations) && !request.specializations.length && curriculum.specializations.length) return { ok: false, reason: 'no_specialization' };
  if (Array.isArray(request.specializations) && request.specializations.length) {
    const found = request.specializations.map((name) => {
      const p = findProgram(curriculum.specializations, String(name));
      if (!p) unmatched.push(String(name));
      return p?.id;
    });
    const ids = [...new Set(found.filter((id): id is string => !!id))];
    if (ids.length && !unmatched.length) specIds = ids;
  }
  let minor = current.minor;
  if (typeof request.minor === 'string') {
    const p = request.minor.trim() ? findProgram(curriculum.minors, request.minor) : undefined;
    if (request.minor.trim() && !p) unmatched.push(request.minor);
    else minor = p?.name ?? '';
  }
  // Special programs (honors, combined degrees, ...) the student joins or leaves
  let specialIds = current.specialIds;
  if (Array.isArray(request.specialPrograms)) {
    const found = request.specialPrograms.map((name) => {
      const p = findProgram(curriculum.availableSpecialPrograms, String(name));
      if (!p) unmatched.push(String(name));
      return p?.id;
    });
    specialIds = [...new Set(found.filter((id): id is string => !!id))];
  }
  if (unmatched.length) return { ok: false, reason: 'unmatched', names: unmatched };
  const sameSpecials = specialIds.length === current.specialIds.length && specialIds.every((id) => current.specialIds.includes(id));
  // Same rule as the What-If Minor Audit: some minors are closed to the student's degree or specialization
  const chosenMinor = minor ? findProgram(curriculum.minors, minor) : undefined;
  const why = chosenMinor && minor !== current.minor ? minorBlockReason(chosenMinor, curriculum.degree, specIds) : null;
  if (why) return { ok: false, reason: 'blocked', minor: chosenMinor, why };
  const sameSpecs = specIds.length === current.specIds.length && specIds.every((id) => current.specIds.includes(id));
  if (sameSpecs && minor === current.minor && sameSpecials) return { ok: false, reason: 'same' };
  return { ok: true, specIds, minor, specialIds, sameSpecials };
}

// Words within a couple of typos of each other ("finanace" / "finance")
function near(a: string, b: string): boolean {
  if (a === b) return true;
  const max = b.length >= 8 ? 2 : b.length >= 5 ? 1 : 0;
  if (!max || Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length] <= max;
}
