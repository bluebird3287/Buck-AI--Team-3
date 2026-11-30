import { authHeaders } from '../lib/tracking';
import React, { useState } from 'react';
import { Plus, Trash2, Loader2, X, FileUp, CheckCircle2, ExternalLink } from 'lucide-react';
import { Semester } from '../data/sampleData';
import {
  StudentRecord,
  SEASONS,
  Season,
  CURRENT_TERM,
  termId,
  parseTerm,
  termStatus,
  newCourse,
  normalizeSemesters,
  ParsedAdvisingReport,
  semestersFromReport,
  entryTermOf,
  termChoices,
  termKey,
  classOf,
  isBlankProfile,
} from '../lib/studentProfile';
import {
  CurriculumLibrary,
  DEFAULT_DEGREE_ID,
  curriculumFor,
  entryWindowLabel,
  findProgram,
  guessDegree,
  isAscDegree,
  guessSpecializations,
  minorBlockReason,
  specialProgramsFor,
} from '../lib/requirements';

// Vercel rejects request bodies over 4.5 MB, and base64 adds about a third.
const MAX_REPORT_BYTES = 3 * 1024 * 1024;
// The Advising Report page in the real BuckeyeLink (as linked from buckeyelink.osu.edu/search)
const ADVISING_REPORT_URL = 'https://buckeyelink.erp.osu.edu/psp/sps/EMPLOYEE/BUCK/c/OSR_CUSTOM_MENU.OSR_ADV_REPORT_CMP.GBL';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const COLLEGES = [
  'Fisher College of Business',
  'College of Arts and Sciences',
  'College of Engineering',
  'College of Education and Human Ecology',
  'College of Food, Agricultural, and Environmental Sciences',
  'College of Medicine',
  'College of Nursing',
  'College of Pharmacy',
  'College of Public Health',
  'College of Dentistry',
  'College of Social Work',
  'John Glenn College of Public Affairs',
  'Other',
];

const STANDINGS = ['Freshman (Year 1)', 'Sophomore (Year 2)', 'Junior (Year 3)', 'Senior (Year 4)', 'Senior (Year 5+)'];

const YEARS = Array.from({ length: 9 }, (_, i) => CURRENT_TERM.year - 5 + i);
// Entering and graduating terms a current student could have
const ENTRY_TERMS = termChoices(CURRENT_TERM.year - 7, CURRENT_TERM.year + 1).reverse();
const GRADUATION_TERMS = termChoices(CURRENT_TERM.year, CURRENT_TERM.year + 7);

interface MyClassesEditorProps {
  library: CurriculumLibrary | null;
  initial: StudentRecord | null;
  onSave: (record: StudentRecord) => Promise<void>;
  onCancel?: () => void;
}

// First-run setup and the "My classes" editor. Students type in the classes they
// already have, since the prototype isn't connected to BuckeyeLink.
export const MyClassesEditor: React.FC<MyClassesEditorProps> = ({ library, initial, onSave, onCancel }) => {
  const [fullName, setFullName] = useState(initial?.full_name ?? '');
  const [major, setMajor] = useState(initial?.major ?? '');
  const [minor, setMinor] = useState(initial?.minor ?? '');
  // Degree (Fisher BSBA, an Engineering BS, or an Arts and Sciences BA/BS/BFA/...); its specializations (ASC: majors) come from the curriculum
  const [degreeId, setDegreeId] = useState<string>(initial?.degree_id ?? DEFAULT_DEGREE_ID);
  // Requirements depend on the entering class (e.g. GE Legacy before Autumn 2022, Accounting Honors Class of 2028+)
  const [entryTerm, setEntryTerm] = useState<string>(initial ? entryTermOf(initial) ?? '' : '');
  const [expectedGraduation, setExpectedGraduation] = useState<string>(initial?.expected_graduation ?? initial?.plan_terms?.graduation ?? '');
  const [specialProgramIds, setSpecialProgramIds] = useState<string[]>(initial?.special_program_ids ?? []);
  const curriculum = library ? curriculumFor(library, degreeId, { entryTerm: entryTerm || null, specialProgramIds }) : null;
  const specialOptions = library ? specialProgramsFor(library, degreeId) : [];
  const isFisher = degreeId === DEFAULT_DEGREE_ID;
  // Arts and Sciences: the degree is BA/BS/BFA/...; its "specializations" are majors, and a student may have two (double major)
  const isAsc = isAscDegree(curriculum?.degree);
  const allowsSecond = isFisher || isAsc;
  const specLabel = isFisher ? 'Fisher specialization' : isAsc ? 'Major' : 'Specialization';
  const specOptions = isAsc ? [...(curriculum?.specializations ?? [])].sort((a, b) => a.name.localeCompare(b.name)) : curriculum?.specializations ?? [];
  const [college, setCollege] = useState(initial?.college ?? 'Fisher College of Business');
  // A student can have a second specialization (e.g. Finance + Tech Innovation)
  const initialSpecs = initial?.specialization_ids?.length
    ? initial.specialization_ids
    : initial?.specialization_id
    ? [initial.specialization_id]
    : [];
  const [specializationId, setSpecializationId] = useState<string>(initialSpecs[0] ?? '');
  const [secondSpecializationId, setSecondSpecializationId] = useState<string>(initialSpecs[1] ?? '');
  const [standing, setStanding] = useState(initial?.class_standing ?? '');
  const [gpa, setGpa] = useState(initial?.gpa != null ? String(initial.gpa) : '');
  const [semesters, setSemesters] = useState<Semester[]>(
    normalizeSemesters(initial?.semesters ?? []).filter((s) => parseTerm(s)),
  );

  const [newSeason, setNewSeason] = useState<Season>(CURRENT_TERM.season);
  const [newYear, setNewYear] = useState<number>(CURRENT_TERM.year);
  const [drafts, setDrafts] = useState<Record<string, { code: string; name: string; credits: string; grade: string }>>({});
  const [earnedCredits, setEarnedCredits] = useState<number | null>(initial?.earned_credits ?? null);
  const [advisorName, setAdvisorName] = useState<string | null>(initial?.advisor_name ?? null);
  const [advisorDirectory, setAdvisorDirectory] = useState(initial?.advisor_directory);
  const [reportImportedAt, setReportImportedAt] = useState<string | null>(initial?.report_imported_at ?? null);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isFirstRun = !initial || isBlankProfile(initial);

  // How the major reads elsewhere in the app: "Finance (BSBA)" or "BS Electrical and Computer Engineering: Computer Engineering"
  const specializationName = (...ids: string[]) => {
    const names = ids.map((id) => curriculum?.specializations.find((p) => p.id === id)?.name).filter(Boolean);
    if (isFisher) return names.length ? `${names.join(' + ')} (BSBA)` : '';
    const degreeName = curriculum?.degree.name ?? '';
    return names.length ? `${degreeName}: ${names.join(' + ')}` : degreeName;
  };

  const chooseDegree = (id: string) => {
    setDegreeId(id);
    setSpecializationId('');
    setSecondSpecializationId('');
    // Special programs belong to a degree (university-wide ones stay)
    setSpecialProgramIds((prev) => prev.filter((sp) => library?.specialPrograms.some((p) => p.id === sp && (!p.parent_id || p.parent_id === id))));
    const chosen = library?.degrees.find((p) => p.id === id);
    if (chosen) setCollege(chosen.college);
  };

  // Reads the advising report on the server and fills in the form for the student to review.
  const importReport = async (file: File) => {
    setError(null);
    setImportMessage(null);
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Upload your advising report as a PDF or an image (PNG/JPG).');
      return;
    }
    if (file.size > MAX_REPORT_BYTES) {
      setError('That file is over 3 MB. Try downloading the report as a PDF again.');
      return;
    }
    setImporting(true);
    try {
      const res = await fetch('/api/parse-advising-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ fileBase64: await fileToBase64(file), mediaType: file.type }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't read that report.");
      const report = data as ParsedAdvisingReport;
      if (report.fullName) setFullName(report.fullName);
      if (report.major) {
        setMajor(report.major);
        const reportDegree = library ? guessDegree(library, report.major) ?? DEFAULT_DEGREE_ID : degreeId;
        if (reportDegree !== degreeId) chooseDegree(reportDegree);
        const guesses = library ? guessSpecializations(curriculumFor(library, reportDegree), report.major) : [];
        if (guesses[0]) setSpecializationId(guesses[0]);
        if (guesses[1]) setSecondSpecializationId(guesses[1]);
      }
      // Match the report's minor to one BuckAI tracks (e.g. "Bus Analytics" -> its exact name)
      setMinor(report.minor ? (library && findProgram(library.minors, report.minor)?.name) || report.minor : '');
      if (report.college) setCollege(COLLEGES.includes(report.college) ? report.college : 'Other');
      if (report.classStanding) setStanding(report.classStanding);
      if (report.gpa != null) setGpa(report.gpa.toFixed(2));
      setEarnedCredits(report.earnedCredits);
      setAdvisorName(report.advisorName);
      setAdvisorDirectory(report.advisorName ? report.advisorDirectory ?? { username: null } : null);
      setReportImportedAt(new Date().toISOString());
      const terms = semestersFromReport(report);
      setSemesters(terms);
      // The report's first term is when the student entered, unless they already chose one
      if (!entryTerm) setEntryTerm(entryTermOf({ semesters: terms }) ?? '');
      const count = terms.reduce((n, t) => n + t.courses.length, 0);
      setImportMessage(`Read ${count} classes across ${terms.length} terms. Check everything below, then save.`);
    } catch (err: any) {
      setError(err?.message || "Couldn't read that report.");
    } finally {
      setImporting(false);
    }
  };

  const addTerm = () => {
    const id = termId(newSeason, newYear);
    if (semesters.some((s) => s.id === id)) return;
    const added: Semester = {
      id,
      name: `${newSeason} ${newYear}`,
      status: termStatus(newSeason, newYear),
      courses: [],
      totalCredits: 0,
      workloadRating: 'Light',
    };
    setSemesters((prev) => normalizeSemesters([...prev, added]));
  };

  const draftFor = (id: string) => drafts[id] ?? { code: '', name: '', credits: '3', grade: '' };
  const setDraft = (id: string, patch: Partial<ReturnType<typeof draftFor>>) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...draftFor(id), ...patch } }));

  const addCourse = (sem: Semester) => {
    const d = draftFor(sem.id);
    if (!d.code.trim()) return;
    const course = newCourse(d.code, d.name, Number(d.credits) || 0, d.grade.trim() || undefined);
    setSemesters((prev) => prev.map((s) => (s.id === sem.id ? { ...s, courses: [...s.courses, course] } : s)));
    setDrafts((prev) => ({ ...prev, [sem.id]: { code: '', name: '', credits: '3', grade: '' } }));
  };

  const removeCourse = (semId: string, idx: number) =>
    setSemesters((prev) => prev.map((s) => (s.id === semId ? { ...s, courses: s.courses.filter((_, i) => i !== idx) } : s)));

  const removeTerm = (semId: string) => setSemesters((prev) => prev.filter((s) => s.id !== semId));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const needsSpecialization = !!curriculum?.specializations.length;
    if (!fullName.trim() || (needsSpecialization && !specializationId)) {
      setError(needsSpecialization ? 'Please enter your name and choose your specialization.' : 'Please enter your name.');
      return;
    }
    // A degree or specialization change can make the chosen minor unavailable
    const chosenMinor = curriculum && minor ? curriculum.minors.find((p) => p.name === minor) : undefined;
    const minorBlocked =
      chosenMinor && minorBlockReason(chosenMinor, curriculum!.degree, [specializationId, secondSpecializationId].filter(Boolean));
    if (minorBlocked) {
      setError(`You can't add the ${chosenMinor!.name}: ${minorBlocked} Choose another minor or None.`);
      return;
    }
    const gpaNum = gpa.trim() ? Number(gpa) : null;
    if (gpaNum != null && (Number.isNaN(gpaNum) || gpaNum < 0 || gpaNum > 4)) {
      setError('GPA must be between 0.00 and 4.00.');
      return;
    }
    const keyOf = (id: string) => {
      const t = parseTerm({ id });
      return t ? termKey(t.season, t.year) : 0;
    };
    if (entryTerm && expectedGraduation && keyOf(expectedGraduation) <= keyOf(entryTerm)) {
      setError('Your expected graduation has to come after the term you entered Ohio State.');
      return;
    }
    // Keep the 4-year plan's graduation term in step with the profile
    const planTerms = initial?.plan_terms && expectedGraduation ? { ...initial.plan_terms, graduation: expectedGraduation } : initial?.plan_terms;
    setSaving(true);
    try {
      await onSave({
        entry_term: entryTerm || entryTermOf({ semesters }) || null,
        expected_graduation: expectedGraduation || null,
        special_program_ids: specialProgramIds,
        ...(planTerms !== undefined ? { plan_terms: planTerms } : {}),
        full_name: fullName.trim(),
        major: specializationName(specializationId, secondSpecializationId) || major.trim(),
        degree_id: degreeId,
        specialization_id: specializationId || null,
        specialization_ids: [specializationId, secondSpecializationId].filter((id, i, all) => id && all.indexOf(id) === i),
        minor: minor.trim() || null,
        college: college || null,
        class_standing: standing || null,
        gpa: gpaNum,
        semesters,
        earned_credits: earnedCredits,
        advisor_name: advisorName,
        ...(advisorDirectory !== undefined ? { advisor_directory: advisorDirectory } : {}),
        report_imported_at: reportImportedAt,
      });
    } catch (err: any) {
      setError(err?.message || 'Could not save. Please try again.');
      setSaving(false);
    }
  };

  const inputCls =
    'w-full text-sm px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#ba0c2f] focus:border-transparent';

  return (
    <div className="min-h-screen bg-[#f6f7f9] py-8 px-4">
      <form onSubmit={handleSave} className="max-w-3xl mx-auto space-y-6">
        <div className="bg-white rounded-lg border border-gray-200 p-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-gray-900">
              {isFirstRun ? 'Set up your BuckAI profile' : 'My profile & classes'}
            </h1>
            <p className="text-sm text-gray-600 mt-1">
              BuckAI isn&apos;t connected to BuckeyeLink yet. Upload your advising report and BuckAI will fill in your
              classes, or add them by hand. Only you can see this.
            </p>
          </div>
          {onCancel && (
            <button type="button" onClick={onCancel} className="p-1.5 text-gray-500 hover:text-gray-900" title="Close">
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <div>
            <h2 className="text-lg font-medium text-gray-900">Upload your advising report</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              In BuckeyeLink, open your Advising Report and save it as a PDF. BuckAI reads your classes, grades, GPA, major,
              and advisor from it. The file itself isn&apos;t saved, and your student ID and birthdate are ignored.
            </p>
            <p className="mt-2 text-sm font-bold text-red-600">
              Click the link below to go straight to your advising report.
            </p>
            <a
              href={ADVISING_REPORT_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#ba0c2f] hover:underline"
            >
              <ExternalLink className="w-4 h-4" />
              Open my Advising Report in BuckeyeLink
            </a>
            <p className="text-xs text-gray-500 mt-1">
              Opens in a new tab. Sign in with your name.# if asked, then print or save the report as a PDF and drop it below.
            </p>
          </div>
          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file && !importing) importReport(file);
            }}
            className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-md p-8 text-center cursor-pointer transition-colors ${
              dragOver ? 'border-[#ba0c2f] bg-red-50' : 'border-gray-300 hover:border-[#ba0c2f] hover:bg-gray-50'
            } ${importing ? 'pointer-events-none opacity-70' : ''}`}
          >
            {importing ? (
              <>
                <Loader2 className="w-7 h-7 text-[#ba0c2f] animate-spin" />
                <span className="text-sm text-gray-700">Reading your report… this can take up to a minute.</span>
              </>
            ) : (
              <>
                <FileUp className="w-7 h-7 text-[#ba0c2f]" />
                <span className="text-sm text-gray-800">
                  <strong>Drop your advising report here</strong> or click to choose a file
                </span>
                <span className="text-xs text-gray-500">PDF, PNG, or JPG · up to 3 MB</span>
              </>
            )}
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={importing}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) importReport(file);
                e.target.value = '';
              }}
            />
          </label>
          {importMessage && (
            <div className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" /> {importMessage}
            </div>
          )}
          {!importMessage && reportImportedAt && (
            <p className="text-xs text-gray-500">
              Last imported from a report on {new Date(reportImportedAt).toLocaleDateString()}. Upload a newer one to refresh.
            </p>
          )}
        </div>

        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <h2 className="text-lg font-medium text-gray-900">About you</h2>
          {(advisorName || earnedCredits != null) && (
            <p className="text-xs text-gray-600">
              {advisorName && <>Advisor: <strong>{advisorName}</strong></>}
              {advisorName && earnedCredits != null && ' · '}
              {earnedCredits != null && <>Earned credits (incl. exam credit): <strong>{earnedCredits}</strong></>}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Name you go by *</span>
              <input className={inputCls} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Alex" />
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Degree *</span>
              <select className={inputCls} value={degreeId} onChange={(e) => chooseDegree(e.target.value)}>
                {!library && <option value={degreeId}>Loading…</option>}
                {[...new Set(library?.degrees.map((p) => p.college))].map((col) => (
                  <optgroup key={col} label={col}>
                    {library!.degrees
                      .filter((p) => p.college === col)
                      .map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {!!curriculum?.specializations.length && (
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>{specLabel} *</span>
              <select
                className={inputCls}
                value={specializationId}
                onChange={(e) => {
                  setSpecializationId(e.target.value);
                  setMajor(specializationName(e.target.value, secondSpecializationId));
                }}
              >
                <option value="">Select…</option>
                {specOptions.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            )}
            {allowsSecond && (
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>{isAsc ? 'Second major (double major)' : 'Second specialization'}</span>
              <select
                className={inputCls}
                value={secondSpecializationId}
                onChange={(e) => {
                  setSecondSpecializationId(e.target.value);
                  setMajor(specializationName(specializationId, e.target.value));
                }}
              >
                <option value="">None</option>
                {specOptions
                  .filter((p) => p.id !== specializationId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
              </select>
            </label>
            )}
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Minor</span>
              {curriculum?.minors.length ? (
                <select className={inputCls} value={minor} onChange={(e) => setMinor(e.target.value)}>
                  <option value="">None</option>
                  {/* A minor from an older profile or report that BuckAI doesn't track stays selectable */}
                  {minor && !curriculum.minors.some((p) => p.name === minor) && <option value={minor}>{minor} (not tracked by BuckAI)</option>}
                  {[...new Set(curriculum.minors.map((p) => p.college))].map((col) => (
                    <optgroup key={col} label={col}>
                      {curriculum.minors
                        .filter((p) => p.college === col)
                        .map((p) => {
                          const blocked = minorBlockReason(p, curriculum.degree, [specializationId, secondSpecializationId].filter(Boolean));
                          return (
                            <option key={p.id} value={p.name} disabled={!!blocked && p.name !== minor} title={blocked ?? undefined}>
                              {p.name}{blocked ? ' (not available with your major)' : ''}
                            </option>
                          );
                        })}
                    </optgroup>
                  ))}
                </select>
              ) : (
                <input className={inputCls} value={minor} onChange={(e) => setMinor(e.target.value)} placeholder="Optional" />
              )}
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>College</span>
              <select className={inputCls} value={college} onChange={(e) => setCollege(e.target.value)}>
                <option value="">Select…</option>
                {COLLEGES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Class standing</span>
              <select className={inputCls} value={standing} onChange={(e) => setStanding(e.target.value)}>
                <option value="">Select…</option>
                {STANDINGS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Cumulative GPA</span>
              <input className={inputCls} value={gpa} onChange={(e) => setGpa(e.target.value)} inputMode="decimal" placeholder="Optional, e.g. 3.45" />
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Entered Ohio State *</span>
              <select className={inputCls} value={entryTerm} onChange={(e) => setEntryTerm(e.target.value)}>
                <option value="">Select…</option>
                {ENTRY_TERMS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-gray-700 space-y-1">
              <span>Expected graduation</span>
              <select className={inputCls} value={expectedGraduation} onChange={(e) => setExpectedGraduation(e.target.value)}>
                <option value="">Select…</option>
                {GRADUATION_TERMS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
          </div>
          {curriculum && entryTerm && (
            <div className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-md px-3 py-2 space-y-1">
              <p>
                <strong>Your requirements:</strong> {curriculum.degree.name}, the version for {entryWindowLabel(curriculum.degree)}
                {expectedGraduation ? ` · ${classOf(expectedGraduation)}` : ''}.
              </p>
              {curriculum.cohortNotes.map((n) => (
                <p key={n} className="text-amber-800">{n}</p>
              ))}
            </div>
          )}
          {specialOptions.length > 0 && (
            <div className="space-y-2">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Honors &amp; special programs</h3>
                <p className="text-xs text-gray-500">
                  Check any program you&apos;ve been admitted to. BuckAI adds its courses to your requirements and applies its waivers
                  (for example, Accounting Honors waives BUSMHR 2292).
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {specialOptions.map((p) => {
                  const version = curriculum?.availableSpecialPrograms.find((v) => v.id === p.id) ?? p;
                  const checked = specialProgramIds.includes(p.id);
                  const specs = [specializationId, secondSpecializationId].filter(Boolean);
                  const needs = p.requires_programs.filter((id) => !specs.includes(id));
                  return (
                    <label
                      key={p.id}
                      className={`flex items-start gap-2 p-2.5 rounded-md border text-xs cursor-pointer ${
                        checked ? 'border-[#ba0c2f] bg-red-50' : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-[#ba0c2f]"
                        checked={checked}
                        onChange={(e) =>
                          setSpecialProgramIds((prev) => (e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)))
                        }
                      />
                      <span>
                        <span className="font-semibold text-gray-900">{p.name}</span>
                        <span className="block text-gray-500">{version.catalog}</span>
                        {checked && needs.length > 0 && (
                          <span className="block text-amber-800">
                            For {needs.map((id) => curriculum?.specializations.find((sp) => sp.id === id)?.name ?? id).join(' / ')} students.
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-medium text-gray-900">Your classes</h2>
              <p className="text-xs text-gray-500 mt-0.5">Filled in from your report, or add a term and its classes by hand.</p>
            </div>
            <div className="flex items-center gap-2">
              <select className="text-sm px-2 py-2 border border-gray-300 rounded-md" value={newSeason} onChange={(e) => setNewSeason(e.target.value as Season)}>
                {SEASONS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select className="text-sm px-2 py-2 border border-gray-300 rounded-md" value={newYear} onChange={(e) => setNewYear(Number(e.target.value))}>
                {YEARS.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
              <button type="button" onClick={addTerm} className="flex items-center gap-1 bg-gray-900 hover:bg-black text-white text-sm px-3 py-2 rounded-md">
                <Plus className="w-4 h-4" /> Add term
              </button>
            </div>
          </div>

          {semesters.length === 0 && (
            <div className="text-sm text-gray-500 border border-dashed border-gray-300 rounded-md p-6 text-center">
              No terms yet. Start with your current term ({CURRENT_TERM.season} {CURRENT_TERM.year}).
            </div>
          )}

          {semesters.map((sem) => {
            const d = draftFor(sem.id);
            const credits = sem.courses.reduce((sum, c) => sum + (Number(c.credits) || 0), 0);
            return (
              <div key={sem.id} className="border border-gray-200 rounded-md overflow-hidden">
                <div className="bg-gray-50 px-4 py-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-gray-900">{sem.name}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded border border-gray-300 bg-white text-gray-600 capitalize">
                      {sem.status.replace('-', ' ')}
                    </span>
                    <span className="text-xs text-gray-500">{credits} credits</span>
                  </div>
                  <button type="button" onClick={() => removeTerm(sem.id)} className="text-gray-400 hover:text-[#ba0c2f]" title="Remove term">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-3 space-y-2">
                  {sem.courses.map((c, idx) => (
                    <div key={idx} className="flex items-center justify-between text-sm bg-white border border-gray-100 rounded px-3 py-1.5">
                      <span>
                        <strong>{c.code}</strong>
                        {c.name !== c.code && <span className="text-gray-600"> · {c.name}</span>}
                        <span className="text-gray-500"> · {c.credits} cr</span>
                        {c.notes && <span className="text-gray-500"> · {c.notes}</span>}
                      </span>
                      <button type="button" onClick={() => removeCourse(sem.id, idx)} className="text-gray-400 hover:text-[#ba0c2f]" title="Remove class">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <div className="grid grid-cols-12 gap-2">
                    <input className={`${inputCls} col-span-3`} placeholder="Code (CSE 2221)" value={d.code} onChange={(e) => setDraft(sem.id, { code: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCourse(sem); } }} />
                    <input className={`${inputCls} col-span-5`} placeholder="Class name (optional)" value={d.name} onChange={(e) => setDraft(sem.id, { name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCourse(sem); } }} />
                    <input className={`${inputCls} col-span-1`} placeholder="Cr" inputMode="numeric" value={d.credits} onChange={(e) => setDraft(sem.id, { credits: e.target.value })} />
                    <input className={`${inputCls} col-span-2`} placeholder="Grade" value={d.grade} onChange={(e) => setDraft(sem.id, { grade: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCourse(sem); } }} />
                    <button type="button" onClick={() => addCourse(sem)} className="col-span-1 flex items-center justify-center bg-[#ba0c2f] hover:bg-[#9d0a27] text-white rounded-md" title="Add class">
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {error && <div className="text-sm text-[#ba0c2f] bg-red-50 border border-red-200 rounded-md px-4 py-2">{error}</div>}

        <div className="flex justify-end gap-3">
          {onCancel && (
            <button type="button" onClick={onCancel} className="px-4 py-2 text-sm rounded-md border border-gray-300 bg-white hover:bg-gray-50">
              Cancel
            </button>
          )}
          <button type="submit" disabled={saving} className="flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-md bg-[#ba0c2f] hover:bg-[#9d0a27] disabled:bg-gray-400 text-white">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {isFirstRun ? 'Save and continue' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
};

