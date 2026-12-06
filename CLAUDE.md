# Buck AI — BuckeyeLink AI Advising Assistant

Team 3 (Buck AI), BUSADM 2802, Fall 2026.

## What this is

An AI academic-advising tool embedded in a mock-up of Ohio State's BuckeyeLink
portal. It exists because OSU undergrads can't reach an advisor during peak
registration (appointments back up for weeks) and course details are scattered
across BuckeyeLink, the Registrar, PDFs, RateMyProfessors, and the OSU subreddit.
The app brings answers into one place, cites OSU rules, and routes anything
high-stakes to a human advisor.

- Stack: React + Vite front end, an Express server (`server.ts`), deployed on Vercel.
- AI: Claude (via `@anthropic-ai/sdk`) powers the advising chat and the 4-year
  roadmap. The server reads `ANTHROPIC_API_KEY`; without it, built-in fallback
  answers are served. The advising chat runs on Claude Sonnet 5.5 (`CHAT_MODEL` in `server.ts`)
  for faster replies; report parsing, advisor summaries and the 4-year plan use Opus 5.5 (`CLAUDE_MODEL`).
- Env var names are Vite-style: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
  (public). `ANTHROPIC_API_KEY` and `SUPABASE_SECRET_KEY` are server-only and never
  get a `VITE_` prefix.

## Roles table — who can do what

These rules apply to every feature. Follow them on every request. Enforce them in
the database (Supabase row-level security), not just on the screen. A logged-out
user who opens a protected page is sent to sign in.

| Action | Student | Advisor | Logged out |
|---|---|---|---|
| View the BuckeyeLink dashboard (holds, profile, credits) | Own only | No | No → sign in |
| Ask the AI advising chat | Yes, as themselves | Yes, as themselves | No → sign in |
| View & rebalance the 4-year roadmap | Own only | No | No → sign in |
| Add / track seat alerts | Own only | No | No → sign in |
| Request after-hours building access | Own only | No | No → sign in |
| Book an advisor appointment | Own only | No | No → sign in |
| Escalate a high-stakes decision to an advisor | Own only (creates a request) | No | No → sign in |
| View faculty evaluations & peer tips | Yes | Yes | Yes, read-only (public) |
| Browse student organizations | Yes | Yes | Yes, read-only (public) |
| View the advisor queue (requests routed in) | No | All requests, own advisees first and flagged | No |
| Act on a routed request (clear a hold, approve/deny) | No | Any request (own advisees, or others' when they have time) | No |
| Set own availability (calendar import, weekly hours, days off) | No | Own only | No |
| View a student's record | Own only | Through a request only | No |

Notes:
- Advisors land on their queue of routed student requests, not on a student
  dashboard. They see a student's details only through that student's request.
- Each student belongs to the advisor named on their Advising Report. The queue opens on
  "My advisees"; "Other students" shows everyone else's requests (flagged with whose advisee
  they are, or "Unassigned") so an advisor with time can answer them.
- Faculty evaluations are public (readable without signing in), like a shared link.
- The signed-in user's ID is saved with everything they create.

## Sign-in

Email magic links via Supabase Auth. No passwords, ever. Collect only an email,
never an OSU password or student ID. Sketch: `docs/wireframes/sign-in.png`.

Only @osu.edu / @buckeyemail.osu.edu addresses can create accounts (trigger `reject_non_osu_signup`
on `auth.users`, plus a check in `SignIn.tsx`); the two demo advisor Gmail logins are allowlisted in
`is_allowed_signup`. This only means something while Supabase "Confirm email" is on.

## Fisher curriculum data

The pilot is Fisher College of Business only. Degree requirements live in Supabase
(`programs`, `requirement_groups`, `requirement_courses`; public read-only) and come from
Fisher's published BSBA curriculum for students who entered Spring 2027 or earlier:
Business Foundation, Advanced Writing, Business Core, General Education, and each
specialization's major core (https://fisher.osu.edu/undergraduate/academics/curriculum-requirements).

- Edit `scripts/fisher_requirements.py`, regenerate the seed SQL in `supabase/migrations/`,
  and apply it. Don't hand-edit the generated SQL.
- Students can have more than one specialization (`student_profiles.specialization_ids`).
  Fisher doesn't publish a double-counting rule, so a course shared by two specializations
  counts for both and is flagged for the advisor. Tech Innovation (new Autumn 2026) comes from
  the OAA proposal's curriculum sheet. Its Builders Studio I–IV are offered Autumn and Spring (including Spring 2027),
  in order, and a student may take up to two in one semester (each studio's prerequisite allows concurrent enrollment;
  `checkSchedule` blocks a third). Per the team, Nov 2026; migration 20261115010000.
- `src/lib/requirements.ts` checks a student's classes against those requirements (grades,
  "choose N" and credit-hour electives, prerequisites) and feeds the result to the AI.
- GE Foundations and Themes (requirement group kind `ge`) are checked against the registrar's
  GEN tags in `src/data/geCourses.json` (refresh each term with `python3 scripts/build_ge_data.py`).
  One course fills one GE category; a Theme is one 4-credit course or two 3-credit courses from
  different subjects; Citizenship plus one other Theme.
- `requirement_courses.offered_terms` (from the Autumn 2026/Spring 2027 schedule; `None` = not
  scheduled) and `min_standing` (30/60/90 earned hours) drive the plan's timing checks.
  Planned courses must be real course codes; only `ELECTIVE` is allowed as a placeholder.
- Fisher's Autumn 2027 redesigned curriculum isn't published yet; add it as new programs
  when it is.
- Fisher minors (kind `minor`) power the What-If Minor Audit. `excluded_programs` marks
  who can't take a minor (`fisher-bsba` = any BSBA student). Regenerate with
  `python3 scripts/fisher_requirements.py minors`.

## Entering class (cohort) and special programs

Requirements depend on when a student entered Ohio State. Students save `entry_term` and
`expected_graduation` (term ids like `autumn-2024`) on their profile; if `entry_term` is empty, their
earliest term on record is used (`entryTermOf`).

- `programs.entry_from` / `entry_through` give the entering terms a version applies to (null = open-ended).
  Other versions of a program point at it with `version_of`; students always save the base id, and
  `curriculumFor(library, degreeId, { entryTerm, specialProgramIds })` swaps in the matching version
  (keeping the base id). With no matching version it uses the closest one and adds a `cohortNotes` warning.
- Current versions: `fisher-bsba` (entered Autumn 2022–Spring 2027) and `fisher-bsba-gel` (before Autumn 2022,
  GE Legacy instead of the current GE). Entrants from Autumn 2027 on get a warning until Fisher publishes the
  redesigned curriculum (add it as a new version). Engineering degrees are the 2026-2027 sheets (`entry_from
  autumn-2026`), so earlier entrants see a "confirm your year's sheet" note.
- Special programs are `kind = 'special'` rows a student opts into (`student_profiles.special_program_ids`):
  Accounting Honors (Class of 2028+ from the program director's structure sheet; `-2027` version for earlier
  classes), Finance Honors, Honors Leadership, Honors Cohort, IBE Core and Software Innovation tracks,
  Honors Research Distinction, Accelerated BSBA/MAcc, and University Honors (`parent_id` null = any degree).
  Each adds requirement groups and can change the degree through `adjustments`
  (`substitute`: ACCTMIS 5200H for 4200; `waive`: BUSMHR 2292 for Accounting Honors, BUSOBA 2321 once
  ACCTMIS 3100H is on the plan, GENED 4001 for IBE). `requires_programs` names the specialization a program
  is for (warning only).
- An honors section always counts for the regular course (ACCTMIS 3200H for ACCTMIS 3200), including prerequisites.
- When the team sends an updated curriculum sheet (e.g. a new honors structure), add it to
  `SPECIAL_PROGRAMS` in `scripts/fisher_requirements.py` as a new version with its entry window, and
  regenerate with `python3 scripts/fisher_requirements.py degree`.

## College of Engineering curriculum data

All 14 College of Engineering BS degrees (2026-2027 admits) live in the same tables, with
`college = 'College of Engineering'`. Specializations name their degree in `programs.parent_id`
(ECE: Electrical/Computer; FABE: Food/Agricultural/Biological/Ecological; Engineering Physics: eight
concentrations; ISE: five tracks; Aviation: non-flight/flight). Each student picks a degree
(`student_profiles.degree_id`; empty = the Fisher BSBA), and `curriculumFor()` in
`src/lib/requirements.ts` gives them that degree's requirements.

- Edit `scripts/engineering_requirements.py` and regenerate
  `supabase/migrations/*_seed_engineering_requirements.sql` (`python3 scripts/engineering_requirements.py degree`).
  It only replaces Engineering rows; don't hand-edit the SQL.
- Sources are each major's 2026-2027 curriculum sheet (linked from
  advising.engineering.osu.edu/current-students/curriculum-sheets-major) plus department elective pages;
  each program's `source_url` names its page. Where a sheet allows two courses to replace one
  (CHEM 1206 + 1208 for CHEM 1210), the pair is an `equivalent` (counted, flagged "confirm with advisor").
- FABE electives and ISE "Connected Skills" lists exist only in the Buckeye Degree Planner, so those
  groups accept engineering/science courses by pattern and tell students to confirm.
- Engineering minors (16, `kind = 'minor'`, ids `minor-<name>`) come from the College of Engineering minors
  list (engineering.osu.edu/students/undergraduate-students/minors) and each minor's official advising sheet on
  the Arts and Sciences minors pages. That's the 14 "(ENG)" minors, including Knowlton's Architectural Studies,
  City and Regional Planning, and Landscape Architectural Studies, plus Computer Science and Computational
  Science. Regenerate `supabase/migrations/*_seed_engineering_minors.sql` with
  `python3 scripts/engineering_requirements.py minors`. Every student sees every minor, Fisher's included.
- Titles, hours, terms, and prerequisites the sheets leave out were filled from OSU Class Search (Autumn 2026,
  Spring 2027); courses on a sheet but on neither schedule are titled "Listed on the minor sheet" and marked
  not scheduled. Where a sheet is out of date, the current course is used and the group's notes say so
  (Humanitarian Engineering's FABENG 3201 is now 3210 + 3211; Global Capstone is CIVILEN 4011/4012).
- `excluded_programs` uses degree ids: Aviation (`eng-aviation`), BME (`eng-biomedical`), Computer Science
  (`eng-cse`), Environmental Engineering (`eng-environmental`), Signal Processing (`eng-ece`), and Engineering
  Sciences (every Engineering degree; it's for non-engineers). Course lists that can't be enumerated ("any
  AVIATN 2000-5000", "any CRPLAN course", "CSE 3000+") use `code_pattern`; capstone/project requirements a
  faculty member must verify are `manual` groups.
- Not covered yet: the Knowlton School's degrees (Architecture, CRP, Landscape Architecture).

## College of Arts and Sciences curriculum data

ASC programs live in the same tables with `college = 'College of Arts and Sciences'`, generated by
`scripts/asc_requirements.py` (`degree` → `supabase/migrations/*_seed_asc_requirements.sql`, `minors` →
`*_seed_asc_minors.sql`; each replaces only ASC rows; don't hand-edit the SQL).

- Model: the degree is the college degree (`asc-ba`, `asc-bs`, `asc-bfa`, `asc-bm`, `asc-bme`, `asc-bsd`, `asc-bae`) holding the
  college requirements (ARTSSCI 1100 survey, world language through 1103, BS calculus, BA extra arts/humanities/social science
  course for Autumn 2026+ entrants, full GE including Math and Natural Science foundations, Civic Literacy). Majors are
  `specialization` rows with `parent_id` = that degree (ids `asc-<major>-<deg>`); a second specialization is a double major
  (UI says "Major" / "Second major"; shared courses are flagged since each major needs 18 unique hours). Majors with tracks
  are one row per track ("Biology: Pre-Health Professions", Math tracks, Neuroscience, Communication, English, International
  Studies, Data Analytics...). C- in major courses and a 2.00 major GPA (the audit reports each major's GPA, like Fisher).
- Versions per degree: base (entered Autumn 2026+), `-gen22` (Autumn 2022–Summer 2026: no BA extra course; Civic Literacy only
  if graduating Spring 2030+), `-gel` (before Autumn 2022: GE Legacy manual group). Sources: ASC's BA/BS/PPA (new GE) and GE Legacy
  sheets (artsandsciences.osu.edu/advising/general-education-requirements/...).
- Course titles, credits, prerequisites and offered terms are filled from `src/data/ascFaculty.json` (OSU Class Search, every
  course under the "Arts and Sciences" academic program; `npm run build:asc-data`), so major lists are mostly codes. A course in
  an ASC/Engineering/Fisher subject on neither schedule is titled "Listed on the advising sheet" and marked not scheduled.
- Sources per major are each department's current sheet/page (`source_url`). Some department sites block scripts (CSE, Earth
  Sciences) or publish only partial lists (arts degrees, several language majors, Speech and Hearing): those majors check the
  core sequence plus subject-pattern electives and say to confirm with the advisor. Tighten them when a full sheet is available.
- Minors (122, ids `minor-asc-<slug>`): from each minor's official advising sheet on artsandsciences.osu.edu/academics/programs/minors.
  Each is one credit-hour group: the courses read from the sheet plus the minor's subjects at 2000+ (`ASC_MINOR_SHEETS`).
  `excluded_programs` lists the same-subject majors. Minors marked (BUS), (ENG), (FAES), etc. belong to other colleges.
- Special programs: ASC Honors (Autumn 2022+, with a pre-AU22 version), Research Distinction, ASC Scholars, the BA/BS + Fisher
  BSBA dual degree, combined BS/MS (Microbiology, Molecular Genetics, Mathematics) and BA/MA (History, Chinese), and pre-health
  prerequisites (open to every degree). `adjustments.colleges` limits a no-parent special program to those colleges' degrees
  (`specialProgramsFor`).
- Faculty Evaluations has an Arts and Sciences tab; its 2.6 MB data is loaded lazily (its own chunk) when the tab opens.
  Office hours and directory emails are still Fisher/Engineering only.

## Health sciences colleges (Medicine/SHRS, Nursing, Public Health, Pharmacy, Dentistry)

Generated by `scripts/health_requirements.py` (`degree` → `supabase/migrations/*_seed_health_requirements.sql`, `admissions` →
`*_seed_health_admissions.sql`; each replaces only its own rows; don't hand-edit the SQL). `college` values: `College of Medicine`,
`College of Nursing`, `College of Public Health`, `College of Pharmacy`, `College of Dentistry`.

- Degrees (ids): SHRS majors (BS in Health and Rehabilitation Sciences) `med-bs-health-sciences`, `med-bs-hims`, `med-bs-mls`
  (tracks: Certification, Medical Science), `med-bs-radsci` (tracks: Echocardiography, Radiation Therapy, Radiography, Sonography),
  `med-bs-respiratory-therapy`; `nur-bsn`, `nur-rn-bsn`; `cph-bsph` (Environmental Public Health, Public Health Methods, Public Health
  Sociology); `phr-bsps` (Healthcare Professions / Drug Discovery pathways); `den-bsdh`. Special programs: BSN Honors, combined BSPH/MPH,
  PharmD Early Assurance, combined BSPS/PharmD. Each degree carries the new GE (SHRS accepts HTHRHSC 4001 for GENED 4001) and Civic Literacy.
- Versions: one per degree, `entry_from autumn-2022` (new GE program guides, 2026); BSPH is the Autumn 2026 guides, so earlier entrants
  get a "confirm" cohort note. Add older/newer sheets as `version_of` rows.
- Athletic Training and Medical Dietetics are no longer bachelor's degrees at Ohio State (now the MAT and the MDN); they're admission
  programs only. Gaps marked "confirm with advisor": Dental Hygiene's professional sequence (not published online), HS major-elective
  sheet (docx), BSPS approved electives/choice sciences (PDF), DPT/MAT/MDN prerequisite lists.
- Sources: SHRS program guides (u.osu.edu/hrssso/program-guides), nursing.osu.edu degree pages, CPH curriculum-guide PDFs, the BSPS
  curriculum page, dentistry.osu.edu, medicine.osu.edu MD admissions; each program's `source_url`. Titles/credits/terms come from
  `src/data/healthFaculty.json` (`npm run build:health-data`: registrar academic programs hrs, med, nur, pbh, phr, den plus
  HUMNNTR/HDFS/KNSISM/EEOB, including graduate-career 5000-level courses). Summer-only professional courses are `offered = {Summer}`;
  variable-credit practicums use the guide's hours.
- Admissions: `admission_programs` + `admission_requirements` (migration 20261129010000; public read-only RLS). One row per program a
  student applies into: undergraduate majors with a separate admission step (BSN pathways incl. RN/LPN/Accelerated, SHRS majors,
  BSPH, BSPS, Dental Hygiene) and graduate/professional programs (MD, PharmD, DDS, MPH, DNP, Graduate-Entry MSN, OTD, DPT, MAT, MDN):
  minimum GPA, admitted-class averages, prerequisite grade, tests, experience hours, deadlines, `aliases` (words students use: "bsn",
  "pre-med", "dental school"), and requirements with `osu_courses` (any one; `A+B` = both). Update deadlines each cycle.
- Minors (10, ids `minor-health-<slug>`, `python3 scripts/health_requirements.py minors` → `*_seed_health_minors.sql`): Aging,
  Bioethics, Health and Wellness, Human Anatomy, Integrative Approaches to Health and Wellness, Medical Laboratory Science, Medical
  Pharmacology (College of Medicine); Epidemiology, Global Public Health (Public Health); Pharmaceutical Sciences (Pharmacy), from each
  minor's advising sheet. Public Health and the Arts is in the ASC minors. The What-If Minor Audit has a section per health college.
- Other tabs: Faculty Evaluations has a lazily loaded Health Sciences tab (`healthFaculty.json`); Scholarships & FAFSA links each health
  college's scholarship page; building access already maps Atwell/Hamilton/Meiling (Medicine), Newton (Nursing), Cunz (Public Health),
  Parks (Pharmacy), Postle (Dentistry). The landing page keeps the "Fisher pilot" label (the pricing pilot) but mentions pre-health
  admissions and every college's minors.
- Chat: `server.ts` calls `admissionFacts()` (`src/lib/admissions.ts`, cached 10 min): programs the question names (or the previous
  question, for short follow-ups) with each prerequisite checked against the student's classes (done / in progress / planned / grade
  too low / partly), the BuckAI curriculum of a matched major in another college, and the list of all admission programs for general
  pre-health questions (`HEALTH_QUESTION`).

## Plan building (term picker)

Every plan build, from the main chat or the 4-Year Plan tab, first opens the term picker (`TermPlanModal`),
pre-filled from the saved `plan_terms` and anything the request says about summers ("only 1-2 online
classes over the summers"; `planPrefsFromText`). `plan_terms` also stores `summerMaxCourses` and
`summerOnline`. Online-only summers use `src/data/onlineCourses.ts` (courses with fully online sections,
from OSU Class Search; Summer 2026 stands in for future summers). Refresh it with
`npm run build:online-courses` when a new summer schedule is posted. Course names come from
`src/data/courseTitles.ts` (`npm run build:course-titles`, which also writes `src/data/courseCatalog.json`: credits and
Autumn/Spring offerings for every scheduled Fisher, Engineering and ASC course).

In the 4-Year Plan, each planned course shows what it's for: a GE course opens its GE alternatives (`geSlotFor`); a course
filling a major/specialization/special-program choice ("choose 2", "9 hours of ECON 3000+") opens that requirement's
alternatives (`choiceSlotFor` / `choiceAlternatives`: the group's own list plus every catalog course matching its
`code_pattern`, minus individual study/research/internships); a required course is tagged "Required for <program>".
An `ELECTIVE` placeholder opens every elective for the student's majors/specializations, minor, and special
programs (`electiveOptions`), each labeled with the requirement it fills, unfinished ones first. Picking an option swaps it into the plan (`handleReplaceCourse`). The AI's requirements text lists catalog options for
pattern-only groups too. After each draft, App.tsx checks the plan
against requirements, summer limits, workload balance, and extra credits, and sends problems back
(up to 3 passes). Then `fillOpenRequirements` (requirements.ts) fills whatever major, minor, special-program or degree
requirement is still missing with real courses: required ones first (intro courses early, 4000-level late), then
choices from the group's list/pattern (lower-level first), replacing `ELECTIVE` placeholders before adding to a term
(max 18 credits), and only where the season, standing and prerequisites check out. Added courses then show the same
"See alternatives" menus. The declared minor's own prerequisites take precedence over a same-named specialization's
(`checkPrerequisites`/`checkSchedule` take the minor as `extra`).

## Chat intents (where a request goes)

`src/lib/chatIntents.ts` decides what a chat message is asking for, with plain patterns so it works even
when the AI is down; the AI's `openTab` / `bookingReason` and `highStakesDecision.actionType` fill gaps.

- Navigation, answered instantly without the AI: booking or moving an advisor appointment (opens Advisor
  Scheduling and pre-fills "What do you want to talk about?" from the message), seat alerts and full classes,
  after-hours building access, "open the X tab", viewing the 4-year plan, and editing classes/GPA/entry term
  (opens My classes). Questions about minors, professors, or remaining requirements go to the AI and get a
  button to the matching tab.
- Big decisions get a "This is a big decision" card (`HighStakesDecisionCard`): dropping a class in the
  current term, withdrawing or taking a term off, Pass/Non-Pass, more than 18 credit hours, taking a class at
  another school, and leaving the degree or college. The card is built by `buildDecision()` from the student's
  own data (their real credit load and full-time status, the requirements the class counts toward, planned
  classes it's a prerequisite for, single-season offerings), never from the AI's wording. The student picks
  "Confirm with my advisor first" (request goes to `advising_requests` and Advisor Scheduling opens with the
  topic filled in), "Go through with it" (after a checkbox, shows the BuckeyeLink steps and can remove the
  class from their BuckAI schedule), or "Never mind".
- Questions ("what happens if I drop…", "should I…") never trigger a card, and specialization or minor changes
  stay with `programChange`. Dropping a class in a planned term is a plan edit, not a big decision.
- A reply's `action` auto-opens its tab only when the reply is new, never when an old chat is reloaded.
- Everything is doable from the chat itself: "set a seat alert for BUSML 4254" adds it to the watch list
  (`newWatchedCourse`), "I need after-hours access to Gerlach Hall" drafts the request email to the granting office
  (with Outlook/mail-app links) and saves it, program changes cover specializations/majors, the minor, and special
  programs (`programChange.specialPrograms`).
- What the AI sees beyond the student's own data: `server.ts` adds "Course facts" for every course named in the
  conversation (`src/lib/courseFacts.ts`: Class Search title, credits, sections per term, instructors, prerequisites,
  description, BuckAI review averages; `vercel.json` `includeFiles` ships `src/data/*.json`), the browser adds
  the full requirements of any minor/special program/specialization the question names (`describeProgramsMentioned`)
  and Summer 2026 online options when a question mentions summer/online. The student's declared minor is part of the
  audit (`audit.minor`), so plans, gaps, and the chat cover it.
- Chat replies render light Markdown (`ChatText`: bold, links, bullets).
- The system prompt explains how BuckAI itself works (Advising Report upload, plans built on request, the declared
  minor in plans since 2026-11-14, the plan dropdowns, what the chat can do) so students can ask about the app in a
  normal conversation; the profile says when the report was uploaded (`reportImportedAt`).
- The chat sees every tab's data: requirements (`describeAudit`), instructors/office hours
  (`describeOfficeHours`), and advisor appointment, seat-alert watch list, and instructor reviews
  (`describeFeatures` in `src/lib/featureContext.ts`). Status questions ("do I have an advisor
  meeting?", "what am I watching?") go to the AI with that data plus a button, not a canned reply.
  The seat-alert watch list lives in `App.tsx` so it survives switching tabs.
- Tabs (`ADVISING_TABS` / `TOOLKIT_TABS` in `AiChatWidget.tsx`). Advising is the selling point, so only advising stays in the
  main row: Advising Assistant, 4-Year Degree Plan, Degree Requirements, What-If Minor Audit, Faculty Evaluations (picking
  instructors is part of advising, per the team), Advisor Scheduling (short labels
  below 1280px). Everything else is in the **Student Toolkit** (Dec 2026), pinned at the right of the row: a hub page of tool
  cards, plus a second row of tool pills while a tool is open: Office Hours, Waitlist & Seat Alerts,
  Scholarships & FAFSA, After-Hours Study Access, Student Organizations, This Week at Ohio State. Chat buttons
  (`openTab`) still open any tool directly. Put a new non-advising feature in `TOOLKIT_TABS`, not the main row.

## Student organizations

`src/data/studentOrgs.json` is every active registered student org on all six campuses (1,582 on 2026-11-16), from
the Ohio Union's public directory API behind https://activities.osu.edu/involvement/student-organizations/find-a-student-org/
(`/public/api/v1/directory/search` and `/org/<id>`). Refresh it each term with `npm run build:student-orgs`
(`scripts/build-student-orgs.mjs`; the unfiltered search returns Columbus only, so it lists each campus).

- **No individual people in the data**: this repo is public, so officers' and advisors' names and emails are dropped, an org
  email that is an officer's name.#@osu.edu address is dropped, and name.# addresses in free text become a pointer to the
  official listing. The script fails if one slips through. Students reach an org through its own email/website/socials or
  the official listing link (the directory's search by name, since it has no per-org URL). Free text is scrubbed too:
  each org's officer/advisor names (from its detail record), bare usernames like `doe.12` with the name written next to
  them, names given with a role or contact ("Jane Doe (President)"), and phone numbers become "an officer" or a pointer
  to the listing, and the build fails if any are left. `node scripts/build-student-orgs.mjs --scrub-only` re-applies
  this to the current file without a refresh. A name written with none of those cues can still slip through.
- The Student Organizations tab (`StudentOrgsView`) loads the JSON lazily (its own chunk). Search and ranking live in
  `src/lib/studentOrgs.ts`, shared with the server so the tab and the chat rank orgs the same way.
- Chat: `ORG_QUESTION` (clubs, orgs, Greek life, honor societies, "get involved") gives a button that opens the tab
  on the question's topic. `server.ts` adds "Student organizations": the best matches for the question, or for the
  student's major when the question is generic ("what clubs should I join?"), and the AI recommends only those.

## This Week at Ohio State (weekly newsletter)

`CampusNewsletterView` (tab `news`, public like Student Organizations) shows a short weekly issue built by `GET /api/newsletter`
from two public Ohio State feeds (`src/lib/newsletter.ts`): the Office of Student Life events RSS (activities.osu.edu, ~10 days
ahead) and the Athletics schedule ICS (ohiostatebuckeyes.com, home games only). One issue per Monday–Sunday week, Eastern time
(from Saturday on it's next week's issue); the server rebuilds it every 6 hours and the CDN caches it, so a new issue starts
on its own each Monday with no cron or database. Sections: up to 4 top picks (scored from the feed's tags, one per category),
home games, "All week long" (anything on 3+ days, listed once), and up to 6 more.

- The feeds have no event photos: each category uses a photo of an OSU landmark in `public/newsletter/` (Wikimedia Commons,
  CC BY-SA / public domain). Credits are in `PHOTO_CREDITS` and the tab's footer; keep them when swapping a photo.
- Chat: `EVENTS_QUESTION` in `chatIntents.ts` ("what's happening on campus this week?") opens the tab without the AI, and the
  AI can set `openTab: 'news'`. The AI never sees the event list, so it must not name events.

## Scholarships & FAFSA

`ScholarshipsAidView` (tab `aid`). The goal is applying to and tracking scholarships inside BuckAI, but Scholarship
Universe (https://osu.scholarshipuniverse.com/) has no API and applications sit behind the OSU sign-in, so for now the tab
links out and covers the rest: aid-year dates with countdowns, school code 003090, a FAFSA checklist (localStorage only;
BuckAI never stores FAFSA or tax data), the student's college scholarship page, and how their current-term credits, GPA and
hours line up with SAP (1.80 first year / 2.00 after, 67% completion, 150% max hours). Dates and SAP rules come from
sfa.osu.edu; **update `AID_YEAR` in the component and the 'aid' facts in `server.ts` each fall**. Chat: `AID_QUESTION` in
`chatIntents.ts` adds a button to the tab; the AI never estimates award amounts or eligibility.

## Office hours (instructors per section)

`public.office_hours` holds who teaches each Fisher section, read from Ohio State's Simple Syllabus
library (Autumn 2026, 369 syllabi; most are visible only to the OSU community). RLS lets only signed-in
OSU accounts read it (`is_osu_user()`); nothing writes through the API. **The rows live only in
Supabase: never commit them to this public repo**, and re-collect them through a signed-in browser
session (Simple Syllabus blocks scripted downloads). OSU's syllabus template has no office-hours
section, so almost every row has `hours_text` null and the tab says to check Carmen; never invent
hours. Students mark their instructor (`student_profiles.office_hours_picks`).

- Each person's card shows their photo (see "Faculty photos" below).

## Faculty photos

Office Hours and Faculty Evaluations (every college) show each professor's photo next to their name (`PersonPhoto`,
`facultyPhotoUrl()` in `src/lib/facultyPhoto.ts`), matched by the OSU username in their email. Source order: their public
Fisher profile headshot (fisher.osu.edu/people/name.#), else their OPIC photo (opic.osu.edu/name.#: Ohio State's self-service
avatar service, uploaded by the person; opted out = buckeye leaf), else initials. OSU's Find People directory has no photos.
`src/data/facultyPhotos.json` holds only links and usernames, never images; refresh it with `npm run build:faculty-photos`
after refreshing any `*Faculty.json` (it checks ~4,400 people; ~10 minutes). Nov 30, 2026: 1,843 of 4,355 have a photo.
Engineering's site blocks scripts and the health colleges have no per-person pages, so they rely on OPIC.

## After-hours building access

The BuckID office issues cards but doesn't grant door access; the department or college that runs
a building does. `src/lib/buildingAccess.ts` maps every building in the After-Hours Study Access tab
to that office (contacts from official OSU pages, each with `sourceUrl`; `verified: false` means a
college fallback, shown as "Confirm with office"; unmapped buildings fall back to FOD card access).
BuckAI writes the request email and the student sends it from their own OSU email (Outlook web,
mail app, or copy). `building_access_requests` tracks each request (RLS: students see, update and
delete only their own). Never put the 19-digit BuckID number in an email (OSU restricted data).

- Students can only request buildings that belong to their own college (`student_profiles.college`):
  `BUILDING_COLLEGE` / `canRequestBuilding()` in `buildingAccess.ts` filter the tab and the chat, and
  `public.building_colleges` + the insert policy enforce it in the database (migration 20261121170334;
  a trigger stops a saved request from being moved to another building). Buildings no college runs
  (Enarson, Bricker, Pomerene, Ohio Union, RPAC, ...) can't be requested. Keep the two maps in sync.

## Advising requests and advisors

Student requests to advisors live in `advising_requests` (RLS: students see their own,
advisors see all and decide). There is no sample data.

- Advisors are rows in `public.advisors` (email, name, `osu_username`, `aliases`, `weekly_hours`). `is_advisor()`
  and `current_advisor_id()` read it, and the app's role comes from it (`resolveRole` in `src/lib/roles.ts`).
- Recruited advisors set themselves up: on sign-in, `/api/advisor-enroll` looks the name.#@osu.edu user up in
  Ohio State's public directory (`src/lib/osuDirectory.ts`, Find People JSON). If their job there is academic
  advising, `enroll_advisor()` (server token only, same as `record_event`) creates their row with the directory's
  name, title and office, and assigns them requests their students already sent. Being named on a student's
  report is not enough on its own (students write their own profiles): the directory must confirm the advising job. Anyone else (a lecturer who advises, a non-OSU demo
  login) is added by hand: insert a row (email lowercase); non-OSU emails also need `is_allowed_signup`.
- Advisors don't have to sign in first (migration 20261130010000): every advisor named on a student's report whose
  directory entry lists an academic-advising job is pre-created by `preenroll_advisor()` (server token only), marked
  `verified_source = 'osu_directory'` ("Verified OSU advisor" badge in the Advisor Center), and given the requests their
  students already sent. It runs when a report is read or looked up, and for everyone daily via `/api/advisor-sync`
  (Vercel cron with `CRON_SECRET`, or by hand with `Authorization: Bearer $EVENTS_WRITE_TOKEN`). Lecturers and anyone
  the directory doesn't list as advising are still skipped. Rows added by hand are `verified_source = 'manual'`.
- `advisors.photo_url`: OSU's Find People directory has no photos, so it's the headshot from the advisor's public
  Fisher staff page, else their OPIC photo (`lookupAdvisorPhoto` in `src/lib/advisorPhoto.ts`). Only the URL is stored,
  in Supabase; no photo = initials. Shown in the Advisor Center header and on the student's Advisor Scheduling tab
  (`AiChatWidget`; falls back to `facultyPhotoUrl(advisorEmail)` when the advisor isn't on BuckAI).
  `AdvisorSchedulingView.tsx` is unused; the live tab is in `AiChatWidget`.
- Students: the advisor named on the Advising Report is looked up in the directory when the report is read
  (`student_profiles.advisor_directory`: username, email, name, title, office; `{username: null}` = not found).
  Older profiles are looked up once on sign-in (`/api/advisor-lookup`). The student sees that advisor's real
  title, office and email; with no advisor on the report they see their college's advising office, never a
  made-up person.
- Assignment: `advisor_for_student()` matches the report's advisor by OSU username (`advisor_directory.username`
  = `advisors.osu_username`), then `advisor_for_name()` matches `student_profiles.advisor_name` to an advisor's
  `full_name` or an alias by first + last name. Trigger `stamp_advising_request` sets
  `advisor_id` on insert (students can't choose), `handled_by` whenever an advisor updates a request, and
  `meeting_advisor_id` (whose calendar a meeting is on: the student's advisor when they book, the acting
  advisor when an advisor schedules). No match = unassigned; any advisor can pick it up and students book
  against standard hours. The demo login tylerrez3@gmail.com has the alias "Lindsay McGory" (the test
  students' advisor); Enzo's demo login has none, so it sees them as other advisors' students.
- Availability per advisor: `advisors.weekly_hours` (minutes, keyed 1=Mon..7=Sun), `advisor_days_off`,
  `advisor_closed_slots` (single 30-minute times), and `advisor_busy_blocks` imported from Google/Outlook.
  `buildWeek()` in `src/lib/advising.ts` combines them; `booked_slot_keys(advisor)` exposes taken times
  without names.
- Calendar import (`src/lib/ics.ts`): advisors paste Google's "Secret address in iCal format" or Outlook's
  published ICS link (`advisor_calendars.feed_url`, readable only by its owner; hosts allowlisted to Google
  and Outlook), or upload an exported .ics. `/api/calendar-sync` fetches feeds as the signed-in advisor
  (their token, so RLS applies); the browser re-syncs feeds older than 6 hours. Only start/end times are
  stored, 8 weeks ahead, never event titles.

## Chat log

Students keep separate chats, like ChatGPT/Claude: `chat_conversations` is the list shown in
the chat tab's sidebar, and each row in `chat_messages` belongs to one (RLS: students read, add,
rename and delete only their own; advisors can't see chats). A new chat isn't saved until its
first message; a trigger names it after the first question and bumps `updated_at`. Opening a
chat reloads its last 200 messages; temporary placeholders (`pending`) aren't saved.

## Funnel tracking (events)

`public.events` gets one row per `visit`, `sign_up`, and `core_action` (a question to the advising chat), each
with the time, a random browser ID (the account ID once signed in), the first-visit `?ref=` tag, and, on
`sign_up`, the "How did you hear about us?" answer. Never store names or emails there.

- RLS on, no policies: nobody reads it through the API. Rows are written only by the server
  (`/api/events`, `/api/advising-chat` in `server.ts`) through `record_event()`, which checks
  `EVENTS_WRITE_TOKEN` (server-only env; its SHA-256 lives in `private.settings`). Reset it with
  `zsh scripts/set-events-token.sh`.
- Visits are sent from `src/lib/tracking.ts` after the page's `load` event, so link previews and mail
  scanners (which don't run scripts) don't count; known bot user agents are dropped too.
- More steps: `plan_built` (a 4-year plan finished building) and `seat_alert_added` come from
  `trackAction()` in the browser, and the server saves them only for a verified signed-in account.
  `advisor_booked` (`advising_requests.category = 'appointment'`) and `advisor_escalated` (any other
  category) come from trigger `on_advising_request_record_event`. Track actions, not every click.
- `ai_fallback` (migration 20261130020000): an AI feature answered without Claude. `events.detail` is `<feature>:<reason>`
  (features `chat`, `report`, `review`, `plan`; reasons `no_key`, `auth`, `credits`, `rate_limit`, `overloaded`, `timeout`,
  `bad_output`, `other`), written by `recordAiFallback()` in `server.ts` through `record_ai_fallback()` (same server token).
  It exists because a dead `ANTHROPIC_API_KEY` silently served canned answers for days in Nov 2026. A run of `auth` or
  `credits` means the key needs replacing. It's not a funnel step; leave it out of "interacted" counts.
- The first `?ref=` tag is kept in localStorage and sent as sign-up metadata; trigger
  `on_auth_user_created_record_event` on `auth.users` writes the `sign_up` row, so the tag survives
  opening the confirmation email on another device.
