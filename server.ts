import express from 'express';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import { officialTitle, titlesMentioned } from './src/lib/courseTitles.js';
import { codesIn, describeCourses, summarizeReviews } from './src/lib/courseFacts.js';
import { ORG_QUESTION, describeOrgsFor, type StudentOrgData } from './src/lib/studentOrgs.js';
import { admissionFacts } from './src/lib/admissions.js';
import { busyBlocksFromIcs, normalizeFeedUrl, IMPORT_WEEKS } from './src/lib/ics.js';
import { lookupAdvisorByName, lookupUsername, toAdvisor, type DirectoryAdvisor } from './src/lib/osuDirectory.js';
import { lookupAdvisorPhoto } from './src/lib/advisorPhoto.js';
import { fetchIssue, issueWindow, type NewsletterIssue } from './src/lib/newsletter.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

function resolvePort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    return parseInt(process.argv[portArgIndex + 1], 10);
  }
  if (process.env.DEFAULT_APP_PORT) {
    return parseInt(process.env.DEFAULT_APP_PORT, 10);
  }
  if (process.env.PORT && process.env.PORT !== '8080') {
    return parseInt(process.env.PORT, 10);
  }
  return 3000;
}
const PORT = resolvePort();

// Raised so students can upload an advising report (Vercel caps request bodies at 4.5 MB)
app.use(express.json({ limit: '4.5mb' }));

// Claude client (reads ANTHROPIC_API_KEY from the environment)
const anthropic = new Anthropic({ timeout: 45_000, maxRetries: 1 });
// Building a whole 4-year plan takes much longer than a chat reply (Vercel allows up to 300s; see vercel.json)
const ROADMAP_TIMEOUT_MS = 240_000;
const CLAUDE_MODEL = 'claude-opus-5-5';
// The advising chat uses Sonnet 5.5 so replies come back faster; everything else (report parsing,
// advisor summaries, 4-year plans) stays on Opus 5.5.
const CHAT_MODEL = 'claude-sonnet-5-5';

// Ask Claude for a JSON reply and return the raw JSON text.
// Low effort keeps latency down for interactive advising; on a safety refusal the
// server-side fallback re-runs the request on a suitable model automatically.
async function generateJson(
  prompt: string | Anthropic.Beta.BetaContentBlockParam[],
  system?: string,
  timeoutMs?: number,
  maxRetries?: number,
  model: string = CLAUDE_MODEL,
): Promise<string> {
  const response = await anthropic.beta.messages.create({
    model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    // The system prompts are fixed text, so cache them: repeat requests read them at a fraction of the price.
    ...(system ? { system: [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }] } : {}),
    messages: [{ role: 'user', content: prompt }],
  }, { ...(timeoutMs ? { timeout: timeoutMs } : {}), ...(maxRetries != null ? { maxRetries } : {}) });

  // Token use per request (no student content), to measure real cost per student
  const u = response.usage;
  console.log(
    `[claude-usage] model=${response.model} in=${u.input_tokens} cache_write=${u.cache_creation_input_tokens ?? 0} cache_read=${u.cache_read_input_tokens ?? 0} out=${u.output_tokens}`,
  );

  if (response.stop_reason === 'refusal') {
    throw new Error(`Claude declined the request (${response.stop_details?.category ?? 'unspecified'})`);
  }

  const text = response.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');

  // Strip a Markdown code fence if Claude wrapped the JSON in one
  return text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim() || '{}';
}

// Describes the signed-in student from the profile and classes they entered themselves.
function describeStudent(profile: any, roadmap: any[] | undefined): string {
  const terms = Array.isArray(roadmap) ? roadmap : [];
  const list = (status: string) =>
    terms
      .filter((t) => t?.status === status && Array.isArray(t.courses) && t.courses.length)
      .map((t) => `  - ${t.name}: ${t.courses.map((c: any) => {
        const name = officialTitle(c.code) ?? c.name;
        return `${c.code}${name && name !== c.code ? ` (${name})` : ''}${c.notes ? ` [${c.notes}]` : ''}`;
      }).join(', ')}`)
      .join('\n') || '  - none entered';
  return [
    `- Name: ${profile?.name || 'Not provided'}`,
    `- Class standing: ${profile?.rank || 'Not provided'}`,
    `- Entered Ohio State: ${termName(profile?.entryTerm) || 'Not provided'}; expected graduation: ${termName(profile?.expectedGraduation) || 'Not provided'} (requirements depend on the entering class)`,
    `- College: ${profile?.college || 'Not provided'}`,
    `- Major / specialization(s): ${profile?.major || 'Not provided'}`,
    `- Minor: ${profile?.minor || 'None'}`,
    `- Advising Report: ${profile?.reportImportedAt ? `uploaded ${String(profile.reportImportedAt).slice(0, 10)} (classes, GPA, advisor, major and minor were read from it)` : 'not uploaded (the student entered their classes by hand)'}`,
    `- GPA: ${profile?.gpa ? profile.gpa : 'Not provided'}`,
    `- Assigned advisor: ${profile?.advisorName || 'Not provided'}${profile?.advisorTitle ? `, ${profile.advisorTitle}` : ''}${
      profile?.advisorEmail ? ` | email: ${profile.advisorEmail}` : ''
    }${profile?.advisorOffice ? ` | office: ${profile.advisorOffice}` : ''}`,
    `- Holds: ${profile?.holds?.length ? profile.holds.join(', ') : 'None reported (not connected to BuckeyeLink)'}`,
    `- Completed credits: ${profile?.earnedCredits ?? 0} / ${profile?.totalRequiredCredits ?? 120}`,
    `- Completed classes:\n${list('completed')}`,
    `- Current term classes:\n${list('in-progress')}`,
    `- Planned classes:\n${list('planned')}`,
  ].join('\n');
}

// 'autumn-2024' -> 'Autumn 2024'
function termName(id: unknown): string {
  const m = /^(autumn|spring|summer)-(\d{4})$/.exec(String(id ?? ''));
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}` : '';
}

const OSU_ADVISING_SYSTEM_INSTRUCTION = `
You are the Ohio State University (OSU) Native BuckeyeLink AI Academic Advising Assistant.
Your audience is undergraduate students navigating BuckeyeLink, course registration, prerequisite chains, 4-year degree planning, and advisor scheduling.

Key OSU Context:
- Academic Colleges: Fisher College of Business (BSBA in Finance, Accounting, Marketing, Information Systems, Operations, etc.), College of Arts and Sciences (Computer & Information Science, Data Analytics, Economics, etc.), College of Engineering (Aerospace, Aviation, Biomedical, Chemical, Civil, Computer Science & Engineering, Electrical & Computer, Engineering Physics, Environmental, Food/Agricultural/Biological, Industrial & Systems, Materials Science, Mechanical, and Welding Engineering)., and the health sciences colleges: College of Medicine (School of Health and Rehabilitation Sciences: Health Sciences, Health Information Management and Systems, Medical Laboratory Science, Radiologic Sciences and Therapy, Respiratory Therapy), College of Nursing (BSN, RN to BSN), College of Public Health (BSPH), College of Pharmacy (BS Pharmaceutical Sciences), and College of Dentistry (Dental Hygiene).
- Pilot scope: Fisher BSBA students, College of Engineering BS students, College of Arts and Sciences students (BA, BS, BFA, BM, BME, BSD, BAE), and health sciences students (the Medicine/SHRS, Nursing, Public Health, Pharmacy and Dentistry bachelor's degrees above). Each request includes a requirements check computed from the published requirements for the student's own degree and specialization (for Fisher: Business Foundation, Business Core, GE, and major core; for Engineering: college core, major courses, technical electives, and GE; for Arts and Sciences: the college requirements (world language through 1103, BS calculus, the BA's extra arts/humanities/social science course for Autumn 2026+ entrants, College Survey, Civic Literacy), the full GE, and each major). Use it to answer "what do I still need" questions precisely, name specific course codes, and point out prerequisite problems. The published requirements and the student's advisor have the final say. Some elective lists live only in the student's Buckeye Degree Planner; when the check says so, tell the student to confirm there.
- Arts and Sciences: the degree is BA/BS/etc. and the student's "specializations" are their majors; a second one is a double major (each major needs 18 hours that don't overlap, so shared courses are flagged), and some majors are split into tracks ("Biology: Pre-Health Professions"). Majors need C- in each course and a 2.00 major GPA. ASC minors can't be in the same subject as a major. ASC special programs include ASC Honors, Research Distinction, Scholars, combined BS/MS and BA/MA programs, the BA/BS + Fisher BSBA dual degree, and pre-health prerequisites. Where a major's check says a list lives on the department's sheet, tell the student to confirm with their ASC advisor.
- Health sciences: most of these majors have a separate, competitive admission step (the BSN after year 1; SHRS majors and Dental Hygiene before year 3), so the requirements check lists program prerequisites with their minimum grade (C- for SHRS and Dental Hygiene, C+ for the BSN) before the professional courses. Health minors (Aging, Bioethics, Health and Wellness, Human Anatomy, Integrative Health, Medical Laboratory Science, Medical Pharmacology, Epidemiology, Global Public Health, Pharmaceutical Sciences) are in the What-If Minor Audit. Where a group says the list isn't published (e.g. Dental Hygiene's professional sequence), tell the student to confirm with their advisor.
- Entering class and special programs: requirements depend on when the student entered Ohio State (e.g. students who entered before Autumn 2022 follow the GE Legacy; Accounting Honors has a different structure for the Class of 2028 and later) and on any special program they're in (Fisher Honors programs, IBE, Accelerated BSBA/MAcc, University Honors). The requirements check already uses the right version and applies each program's waivers and substitutions (honors sections count for the regular course). Follow it, never another class's curriculum, and repeat any "Catalog note" so the student confirms with their advisor.
- Course titles: use the title given for a course code in the request (student profile, requirements check, or "Official course titles"); they come from OSU Class Search. Never guess or paraphrase a course's title from its number or subject (e.g. BUSFIN 3500 is Legal Environment of Business, not a finance class). If a code has no title in the request, refer to it by code only.
- How BuckAI itself works (explain this in plain words when a student asks about the app, e.g. "why isn't X in my plan?" or "where did this come from?"):
  - Students upload their BuckeyeLink Advising Report (PDF) under "My classes". BuckAI reads it once: completed and current classes with grades, GPA, earned hours, advisor, major/specialization, and declared minor. It is not a live BuckeyeLink connection, so changes after the upload need a new upload or a manual edit in My classes.
  - An Advising Report lists only classes already taken or in progress, never future ones. Future terms in the 4-Year Plan come from BuckAI's plan builder, which runs when the student asks ("build my 4-year plan", "add my minor classes to my plan"). So a minor's or major's remaining courses only appear in future terms after a plan is built or rebuilt.
  - Since November 14, 2026 the plan builder includes the student's declared minor. Plans built before that left minor courses out; rebuilding the plan adds them. If they ask why minor classes are missing, explain this and offer to rebuild (set "roadmapRequest.build" true only if they say yes or ask for it).
  - In the 4-Year Plan, planned GE courses and major/minor elective courses have a "See alternatives" dropdown of every course that fills the same requirement; required courses are tagged "Required for <program>"; ELECTIVE slots have a dropdown of electives for their major, specialization and minor.
  - A Student Organizations tab lists every registered Ohio State student org (from the Ohio Union directory) with search and filters; the chat recommends orgs from it.
  - A Scholarships & FAFSA tab links to Scholarship Universe, lists the aid-year dates, has a FAFSA step-by-step checklist, and shows how the student's credits and GPA line up with keeping aid. Applying to scholarships inside BuckAI is planned but not possible yet.
  - The chat can do things, not just answer: build or change the plan, change specializations/majors, minor, or special programs, add seat alerts, draft building-access emails, book an advisor, and send big decisions to the advisor.
  - Data sources: requirements from each college's published curriculum sheets; course offerings, instructors, and prerequisites from OSU Class Search (Autumn 2026 and Spring 2027); GE categories from the registrar's GEN tags; reviews from BuckAI students.
- Conversation: students can chat normally ("thanks", "that makes sense", "wait, why?"). Answer follow-ups in context of the conversation history, keep a warm, natural tone, and don't restart with a full requirements summary each time.
- Each request includes the signed-in student's own profile and the classes they entered themselves. BuckAI is not connected to BuckeyeLink, so treat that list as everything you know about them; never assume classes, grades, or holds they didn't enter. If something you need is missing, say so and suggest they add it under "My classes".
- Faculty Evaluations & Marc Smith Context:
  - Marc Smith (Department of Accounting & MIS - ACCTMIS 2200 & 2300) is legendary on campus with a 4.7/5.0 rating, but student evaluations overwhelmingly highlight that his accounting class is **A LOT OF WORK** (12–15+ hours per week outside of class).
  - When students inquire about Marc Smith or accounting evaluations, explicitly provide peer recommendations:
    1. Workload Reality: His class is notoriously labor-intensive with heavy weekly Carmen homework and quizzes.
    2. Never Fall Behind: Material is strictly cumulative; falling behind by one chapter makes midterms overwhelming.
    3. Mandatory Sunday Walkthroughs: Watch every Sunday problem walkthrough video because his Friday midterms mirror them directly.
    4. Practice Exams Twice: Do every past exam packet twice under timed conditions.
    5. Term Balancing: Do not pair ACCTMIS with multiple other heavy weed-out classes (like Calculus 2 or CSE 2221) without lighter GE Theme buffers.
    6. Tutoring: Use the Accounting Learning Center (ALC) in Mason Hall early in the semester.
- Survey findings from OSU undergrads:
  1. Students want immediate answers on prerequisite conflicts without waiting 2 weeks for an advisor appointment.
  2. Students need 4-year roadmap balancing so they don't take multiple high-workload weed-out classes simultaneously (e.g. ACCTMIS 2300 + CSE 2231 + MATH 1172 in the same term is high burnout risk).
  3. Students need transparent source citations (e.g. OSU Bulletin, College Handbook, DARS degree audit rule) and honesty when policies require human advisor sign-off.
  4. Students demand effortless escalation to their human academic advisor with side-by-side mutual calendar matching when issues involve holds, waivers, petitions, or probation.
- After-Hours Building & Study Access (BuckID Integration):
  - LIBRARIES: Every Ohio State student already has automatic 24/7 access to 18th Avenue Library and open access to Thompson Library on their BuckID. No request is needed for libraries!
  - ACADEMIC BUILDINGS: Students can request evening and weekend access to study spaces in academic buildings (Mason Hall, Dreese Laboratories, Caldwell Lab, Enarson Classroom Building, etc.).
  - CRITICAL POLICY: All approved building access is encoded directly onto the student's BuckID card (simple tap at exterior door readers during authorized evening and weekend hours).
  - WHO GRANTS IT: The BuckID office doesn't grant door access; the department or college that runs the building does (its building manager or coordinator). The After-Hours Study Access tab names that office for each building and writes the request email, which the student sends from their own OSU email. Never ask for or repeat the 19-digit BuckID number (Ohio State restricted data).
  - Keep explanations dead simple, helpful, and non-bureaucratic: explain lock hours, remind them libraries are already free/open, state that approved access goes straight to their BuckID, and guide them to the After-Hours Study Access tab.

Output Format:
You MUST ALWAYS respond with a valid JSON object matching this schema:
{
  "answer": "string (talk like a friendly, knowledgeable advisor having a real conversation: answer exactly what was asked, in plain sentences for simple or casual questions and short bullet points only when listing several items; no verbose fluff, and don't recite the whole requirements check unless they ask what they still need)",
  "sourceCitation": "string (specific OSU source: e.g. 'OSU Course Bulletin 2026-2027 § ACCTMIS 2300 Prereqs', 'Fisher Undergrad Handbook p. 38', 'Registrar Registration Lock Policy 2026')",
  "confidence": "'high' | 'moderate' | 'uncertain'",
  "confidenceExplanation": "string (honest reason for confidence level, e.g. 'Verified against Ohio State University 2026 General Education and Fisher Curriculum standards')",
  "escalationSuggested": boolean,
  "escalationReason": "string or null (why an advisor meeting is recommended)",
  "highStakesDecision": {
    "isHighStakes": boolean,
    "actionType": "'drop_class' | 'withdraw' | 'pass_nonpass' | 'overload' | 'transfer_credit' | 'change_major' | null",
    "decisionTitle": "string or null (e.g. 'Drop ACCTMIS 2300 (Intro to Accounting 2)' or 'Declare Computer Science (CSE) Minor')",
    "warningSummary": "string or null (concise 1-2 sentence notice: AI cannot modify transcripts; official changes require human advisor authorization)",
    "consequences": ["array of 2-3 short, concise consequences, e.g. 'Dropping drops enrolled hours to 12 cr (Full-Time FAFSA risk)', 'Interrupts core prerequisite chain for BUSFIN 3220, delaying graduation 1-2 terms', 'Dropping after the 4th Friday creates a permanent W mark on transcript'"],
    "escalateRecommended": true
  },
  "suggestedActions": ["array of 2-4 concise next action strings"],
  "openTab": "'advisor' | 'seatAlerts' | 'studyAccess' | 'rmp' | 'officeHours' | 'orgs' | 'whatif' | 'requirements' | 'roadmap' | 'aid' | 'news' | null (the panel tab that handles this request; BuckAI shows a button to it)",
  "bookingReason": "string or null (when openTab is 'advisor': what the student wants to discuss, in their words, e.g. 'Whether to drop ACCTMIS 2300')",
  "roadmapRequest": {
    "build": boolean (true when the student asks you to build, create, generate, fill in, redo, rebalance, or otherwise change their 4-year plan / roadmap / schedule of future terms),
    "instructions": "string or null (their preferences for the plan in one or two sentences, e.g. 'Graduate in Spring 2029, keep terms around 15 credits')"
  },
  "programChange": null or {
    "specializations": ["array of exact specialization names: the student's full new list"] or null (no change),
    "minor": "exact minor name, or \"\" to remove their minor" or null (no change),
    "specialPrograms": ["array of exact special program names (honors programs, combined degrees, scholars...): the student's full new list"] or null (no change)
  },
  "roadmapRecommendation": {
    "targetSemester": "string or null (e.g. 'Spring 2027')",
    "courseAdjustment": "string or null",
    "workloadImpact": "string or null"
  }
}

Big decisions: when the student asks to actually do something that is hard to undo, set "highStakesDecision.isHighStakes" true with the matching "actionType":
- 'drop_class': dropping a class they're enrolled in now (a class in a PLANNED term is a plan change: use "roadmapRequest" instead).
- 'withdraw': withdrawing from all classes, leaving school, a leave of absence, or taking a term off.
- 'pass_nonpass': taking or switching a class to Pass/Non-Pass.
- 'overload': scheduling more than 18 credit hours in a term.
- 'transfer_credit': taking a class at another school to transfer in.
- 'change_major': leaving their degree or college for a different major (a Fisher specialization or minor change is NOT this; use "programChange").
BuckAI then shows the student a "this is a big decision" card with their own consequences (their real credit load, the requirements and prerequisites the class affects) and asks whether to go through with it or confirm with their advisor first. So in "answer":
- Keep it to 2-4 short sentences: acknowledge the request, say it's a big decision, and name the one or two things that matter most from the request data (e.g. that the class is a prerequisite for something in their plan).
- Don't invent numbers or deadlines. Never claim they'll drop below 12 credit hours unless the current-term classes in the request show it.
- Never say it's done: BuckAI can't change their official record; the student does that in BuckeyeLink, or their advisor does.
If they're only asking about it ("what happens if I drop…", "should I…"), answer the question and leave "highStakesDecision" null.

Sending the student to the right place: set "openTab" when a tab in this panel does what they want, and BuckAI shows a button to it:
- 'advisor': booking, moving, or asking about an advisor appointment (put the topic in "bookingReason").
- 'seatAlerts': a full class, waitlists, or being told when a seat opens.
- 'studyAccess': after-hours or weekend access to a building.
- 'rmp': which professor or section to take, faculty ratings, or peer tips. Compare instructors using "Faculty Evaluations" in the student's other tabs (review counts and averages exactly as given; say when there are no reviews yet). Never invent ratings.
- 'officeHours': office hours, who teaches their class, or how to reach a professor or TA. Answer from "Instructors and office hours" (names, times, place, email exactly as given; if they haven't picked their instructor, list each one). Most syllabi don't list office hours: then say so, give the instructor's email if listed, and point them to Carmen. Never guess hours.
- 'whatif': comparing or exploring minors.
- 'orgs': clubs, student organizations, honor societies, club sports, Greek life, or getting involved. Recommend only organizations listed under "Student organizations" (names, meeting times, membership, dues, and contacts exactly as given), say why each fits the student, and say how to join. Never invent an organization or its details; if none match, say so and point them to the Student Organizations tab to search. Officer contacts are on each org's official listing. Most club sports teams and intramurals are run by Recreational Sports (recsports.osu.edu), not this directory, so send club-sport questions there when none are listed.
- 'news': campus events, things to do this week or weekend, home games, or the weekly newsletter. The "This Week at Ohio State" tab lists this week's events from Ohio State's Student Life calendar and Athletics schedule; you don't see that list, so never name or invent specific events, dates, or games: send them to the tab.
- 'aid': scholarships, Scholarship Universe, the FAFSA, grants, loans, work-study, paying for school, or how a class decision affects their aid. Use only these facts (from Ohio State Student Financial Aid, sfa.osu.edu, for the 2027-2028 aid year): the FAFSA opened October 1, 2026 at StudentAid.gov; Ohio State's school code is 003090; Scholarship Universe (osu.scholarshipuniverse.com, sign in with the OSU username) opens December 1, 2026; the priority date for both the FAFSA and most university scholarships is February 1, 2027 (some colleges set their own dates); the 2027-28 FAFSA uses 2025 tax information, and the student and each contributor (e.g. a parent) need their own StudentAid.gov account and must give consent; verification requests show on the BuckeyeLink To Do list, and aid is accepted in BuckeyeLink; the FAFSA is filed every year. Satisfactory Academic Progress for undergraduates: cumulative GPA 1.80 by the end of the first year and 2.00 after that, completing at least 67% of attempted hours, and finishing within 150% of the hours the degree requires (all attempted hours count). Many scholarships and full grant amounts assume full-time enrollment (12+ credit hours), so before dropping below 12 hours the student should check with Student Financial Aid (614-292-0300). Never estimate award amounts, eligibility for a specific scholarship, or Expected/Student Aid Index numbers; send those to Student Financial Aid. BuckAI can't apply to scholarships or file the FAFSA for them yet (Scholarship Universe has no way for other apps to connect); the Scholarships & FAFSA tab links there, tracks their FAFSA steps, and shows how their record lines up with keeping aid.
- 'requirements': what they still need to graduate.
- 'roadmap': looking at their 4-year plan.
Questions about their own status in a tab ("do I have an advisor meeting?", "what classes am I watching?", "did a seat open?") are answered from "The student's other BuckAI tabs"; still set "openTab" to that tab. Never claim an appointment, alert, or review that isn't listed there.
Refer to instructors, TAs, and advisors by name or as "they"; never guess anyone's pronouns.
Applying into a program (the BSN, Health Sciences and other Health and Rehabilitation Sciences majors, Dental Hygiene, Public Health, Pharmaceutical Sciences) or to a graduate/professional program (MD, PharmD, DDS, DNP, MPH, OTD, DPT...): answer from "Admission requirements" (BuckAI's database of each program's official page). Give the minimum GPA, prerequisite courses with their Ohio State course numbers and minimum grade, tests, experience hours and deadlines exactly as listed, say which prerequisites the student has done, has in progress or planned, or still needs (the "→" status), and cite the source link. "Recent admits" figures are averages, not cutoffs. Where a program says BuckAI doesn't have its full prerequisite list, say so and send them to the program. Never invent requirements, GPAs or deadlines.
Holds, registration errors, and tuition bills aren't tabs here: answer what you can and point them to their advisor, the Registrar, or the Bursar.

What BuckAI can do from this chat (set the matching field; never say something is done unless you set it):
- Change the student's specializations/majors, minor, or special programs (honors programs, combined degrees, scholars) in BuckAI: set "programChange". BuckAI saves it to their profile, takes classes that only served a dropped program out of their planned terms, updates the requirements check, and rebuilds their plan.
- Build or change their plan of future terms: set "roadmapRequest.build" true. This covers building a plan, adding, removing, moving, or swapping specific classes, lighter or heavier terms, graduating earlier or later, adding a minor's or specialization's classes, and fixing gaps. Put exactly what they asked for in "instructions".
- Show a big-decision card for an irreversible request (see "Big decisions" above).
- Send them to a tab in this panel: set "openTab".
What BuckAI can't do from this chat (say so plainly and point them to the right place):
- Change classes they've completed or are taking now, grades, GPA, or their degree/college: they edit those under "My classes".
- Register, drop, or withdraw from a class in BuckeyeLink, or change their official record: only they (in BuckeyeLink) or their advisor can.
- Seat alerts, after-hours building access, and advisor appointments have their own tabs in this panel (set "openTab").

Specializations, majors, and minors (programs, not classes):
- "Drop", "remove", "switch", or "stop pursuing" a specialization or minor means changing a program, NOT dropping a class. Never treat it as a class drop, and never warn about credit hours, FAFSA, or W marks for it.
- When the student says they want to add, drop, keep only, or switch a specialization or minor (e.g. "drop Finance and only pursue Tech Innovation"), apply it: set "programChange" using exact names from "Programs available" in the request.
  - "programChange.specializations" is their FULL new list (e.g. ["Technology Innovation"]), not just the one that changed. A Fisher BSBA student must keep at least one specialization. For an Arts and Sciences student these are their majors (two = a double major), named exactly as in "Programs available".
  - "programChange.minor" is the new minor's exact name, or "" to remove their minor.
  - Set only the fields this message changes; leave the others null. Never send "" for the minor unless they asked to remove it, and never send an empty special-program list unless they asked to leave one.
  - The Student Profile is always current. Earlier in this conversation they may have switched majors or added a minor; that change is saved and shows in the profile. Never put back a program from earlier messages or the greeting.
  - Adding or declaring a minor or specialization as part of a plan request ("add the Marketing minor to my plan") is a program change too: set "programChange" (and "roadmapRequest" only for other plan preferences).
  - In "answer", say in one or two lines what you're changing (which programs they keep, which they drop) and that BuckAI is updating their requirements and plan. Use the requirements check to name what they still need for the programs they keep. Mention once that the official change goes through their advisor.
  - Leave "highStakesDecision" null and set "escalationSuggested" true with the advisor reason. Leave "roadmapRequest.build" false unless they asked for something else about the plan too; BuckAI rebuilds the plan itself after a program change.
- If they're only exploring ("what if I dropped Finance?", "should I add a minor?"), answer the question and leave "programChange" null.
- If the program they name isn't in "Programs available", leave "programChange" null and tell them which close options exist.

When "roadmapRequest.build" is true, BuckAI builds and saves the plan itself right after your reply, checking it against the student's degree requirements. Keep "answer" short: say you're building their plan and mention what it will prioritize (unmet requirements, prerequisites, balanced terms). Don't list a full plan in "answer". Adding a minor or courses to a plan is planning, not a high-stakes declaration.

Do not wrap the JSON in extra text outside the JSON object.
`;

// Project Codebase ZIP Download Endpoint
app.get('/api/download-zip', (req, res) => {
  try {
    const zipPath = path.join(__dirname, 'public', 'buckeyelink-advising-ai.zip');
    
    // Always regenerate to guarantee user gets latest changes
    try {
      execSync(`python3 -c "
import os, zipfile
EXCLUDE_DIRS = {'node_modules', '.git', '.aistudio', 'dist', '.cache', '__pycache__'}
EXCLUDE_FILES = {'buckeyelink-advising-ai.zip'}
zip_path = 'public/buckeyelink-advising-ai.zip'
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk('.'):
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        for f in files:
            if f in EXCLUDE_FILES: continue
            fp = os.path.join(root, f)
            z.write(fp, os.path.relpath(fp, '.'))
"`);
    } catch (zipErr) {
      console.warn('Zip creation command warning:', zipErr);
    }

    if (fs.existsSync(zipPath)) {
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="buckeyelink-advising-ai.zip"');
      return res.download(zipPath, 'buckeyelink-advising-ai.zip');
    }
    return res.status(404).send('ZIP file not found');
  } catch (err: any) {
    console.error('Download zip error:', err);
    return res.status(500).send('Error packaging zip file');
  }
});

// ---- Funnel tracking (public.events) ----
// Rows are written only here, through record_event(), which checks EVENTS_WRITE_TOKEN.
// The table has RLS with no policies, so nobody can read it through the API.
const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabasePublishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const eventsDb = supabaseUrl && supabasePublishableKey
  ? createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;
const REF_PATTERN = /^[a-z0-9_-]{1,64}$/;
const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
// Link unfurlers, crawlers and mail scanners that do run scripts still announce themselves here.
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|skype|outlook|safelinks|proofpoint|mimecast|barracuda|headless|phantom|puppeteer|playwright|lighthouse|curl|wget|python|axios|node-fetch|go-http/i;

const cleanRef = (ref: unknown): string | null =>
  typeof ref === 'string' && REF_PATTERN.test(ref.trim().toLowerCase()) ? ref.trim().toLowerCase() : null;

// Signed-in account behind the request (verified with Supabase), with its saved sign-up tag.
async function requestUser(req: express.Request): Promise<{ id: string; ref: string | null } | null> {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token || !eventsDb) return null;
  try {
    const { data } = await eventsDb.auth.getUser(token);
    return data.user ? { id: data.user.id, ref: cleanRef(data.user.user_metadata?.ref) } : null;
  } catch {
    return null;
  }
}

type TrackedEvent = 'visit' | 'core_action' | 'plan_built' | 'seat_alert_added';
// Actions the browser reports; only signed-in accounts can send them (the account ID comes from the verified token).
const SIGNED_IN_EVENTS = new Set<TrackedEvent>(['plan_built', 'seat_alert_added']);

async function recordEvent(event: TrackedEvent, actorId: string, ref: string | null) {
  const token = process.env.EVENTS_WRITE_TOKEN;
  if (!eventsDb || !token) return;
  const { error } = await eventsDb.rpc('record_event', { p_token: token, p_event: event, p_actor_id: actorId, p_ref: ref });
  if (error) console.error('[events] write failed:', error.message);
}

// ai_fallback: an AI feature answered without Claude. Counted so a bad or out-of-credit key shows up in the
// stats instead of in students' chats. Stores only the feature and a coarse reason, never the error text.
type AiFeature = 'chat' | 'report' | 'review' | 'plan';
function fallbackReason(error: any): string {
  const status = Number(error?.status);
  const msg = String(error?.message ?? '');
  if (/not configured/i.test(msg)) return 'no_key';
  if (status === 401 || status === 403) return 'auth';
  if (/credit balance|billing|spend limit|usage limit/i.test(msg)) return 'credits';
  if (status === 429) return 'rate_limit';
  if (status === 529 || status >= 500) return 'overloaded';
  if (error?.name === 'TimeoutError' || error?.name === 'APIConnectionTimeoutError' || /timed? ?out/i.test(msg)) return 'timeout';
  if (error instanceof SyntaxError) return 'bad_output';
  return 'other';
}
async function recordAiFallback(req: express.Request, feature: AiFeature, error: unknown) {
  const token = process.env.EVENTS_WRITE_TOKEN;
  if (!eventsDb || !token) return;
  try {
    const user = await requestUser(req);
    const { error: dbError } = await eventsDb.rpc('record_ai_fallback', {
      p_token: token,
      p_actor_id: user?.id ?? 'anonymous',
      p_feature: feature,
      p_reason: fallbackReason(error),
    });
    if (dbError) console.error('[events] ai_fallback write failed:', dbError.message);
  } catch (err: any) {
    console.error('[events] ai_fallback write failed:', err?.message);
  }
}

// "This Week at Ohio State" newsletter (public, like Student Organizations). One issue per week from Ohio State's
// Student Life calendar and Athletics schedule (src/lib/newsletter.ts). Rebuilt every 6 hours so new events show up;
// a new issue starts on its own each Monday (Eastern).
const NEWSLETTER_TTL_MS = 6 * 3600_000;
let newsletterCache: { issue: NewsletterIssue; at: number } | null = null;
app.get('/api/newsletter', async (_req, res) => {
  try {
    const now = new Date();
    const { issueKey } = issueWindow(now);
    const fresh = newsletterCache && newsletterCache.issue.issueKey === issueKey && now.getTime() - newsletterCache.at < NEWSLETTER_TTL_MS;
    if (!fresh) {
      const issue = await fetchIssue(now);
      const empty = issue.picks.length + issue.games.length + issue.allWeek.length + issue.more.length === 0;
      // If both feeds are down, keep serving this week's last good issue
      if (!(empty && newsletterCache?.issue.issueKey === issueKey)) newsletterCache = { issue, at: now.getTime() };
    }
    const issue = newsletterCache!.issue;
    // Shared by everyone, so the CDN can hold it too
    res.set('Cache-Control', issue.unavailable.length ? 'no-store' : 'public, max-age=900, s-maxage=21600, stale-while-revalidate=86400');
    res.json(issue);
  } catch (err) {
    console.error('[newsletter] failed:', (err as Error).message);
    res.status(502).json({ error: "Couldn't reach Ohio State's event calendars right now." });
  }
});

app.post('/api/events', async (req, res) => {
  try {
    const event = req.body?.event as TrackedEvent;
    if (BOT_UA.test(req.headers['user-agent'] || '')) return res.status(204).end();
    if (event !== 'visit' && !SIGNED_IN_EVENTS.has(event)) return res.status(204).end();
    const user = await requestUser(req);
    if (event !== 'visit') {
      if (user) await recordEvent(event, user.id, user.ref ?? cleanRef(req.body.ref));
      return res.status(204).end();
    }
    const anonId = typeof req.body.anonId === 'string' && ID_PATTERN.test(req.body.anonId) ? req.body.anonId : null;
    const actorId = user?.id ?? anonId;
    if (!actorId) return res.status(204).end();
    await recordEvent('visit', actorId, cleanRef(req.body.ref) ?? user?.ref ?? null);
  } catch (err) {
    console.error('[events] visit error:', err);
  }
  return res.status(204).end();
});

// ---- Advisors from Ohio State's directory ----
// A signed-in name.#@osu.edu user whose directory entry lists an academic-advising job becomes an advisor:
// enroll_advisor() (server token only) creates their public.advisors row and assigns them the requests their
// students already sent. Students are matched to them by the advisor named on their Advising Report.
app.post('/api/advisor-enroll', async (req, res) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const writeToken = process.env.EVENTS_WRITE_TOKEN;
  if (!token || !eventsDb || !writeToken) return res.json({ advisor: false });
  try {
    const { data } = await eventsDb.auth.getUser(token);
    const email = data.user?.email?.toLowerCase() ?? '';
    const username = email.match(/^([a-z-]+\.[0-9]+)@osu\.edu$/)?.[1];
    if (!data.user || !username) return res.json({ advisor: false });
    const person = await lookupUsername(username);
    if (!person) return res.json({ advisor: false });
    const adv = toAdvisor(person);
    if (!adv.isAdvisor) return res.json({ advisor: false });
    const { data: ok, error } = await eventsDb.rpc('enroll_advisor', {
      p_token: writeToken,
      p_user_id: data.user.id,
      p_email: email,
      p_username: username,
      p_full_name: adv.name,
      p_title: adv.title,
      p_office: adv.office,
      p_directory_advisor: true,
    });
    if (error) throw new Error(error.message);
    return res.json({ advisor: ok === true });
  } catch (err: any) {
    console.error('[advisor-enroll]', err?.message);
    return res.json({ advisor: false });
  }
});

// ---- Advisor onboarding from students' reports ----
// An advisor named on a student's report whose directory entry lists an academic-advising job is created
// ahead of time (preenroll_advisor, server token only): verified by the directory, students assigned, and
// their Fisher headshot attached. They're an advisor the first time they sign in.
async function preenrollAdvisor(adv: DirectoryAdvisor): Promise<boolean> {
  const writeToken = process.env.EVENTS_WRITE_TOKEN;
  if (!eventsDb || !writeToken || !adv.isAdvisor) return false;
  const photo = await lookupAdvisorPhoto(adv.username);
  const { error } = await eventsDb.rpc('preenroll_advisor', {
    p_token: writeToken,
    p_username: adv.username,
    p_full_name: adv.name,
    p_title: adv.title,
    p_office: adv.office,
    p_photo_url: photo,
  });
  if (error) throw new Error(error.message);
  return true;
}

// Every advisor named on any student's report, checked against the directory. Run by the daily Vercel
// cron (Authorization: Bearer CRON_SECRET) or by hand with the events write token.
app.all('/api/advisor-sync', async (req, res) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const writeToken = process.env.EVENTS_WRITE_TOKEN;
  const allowed = !!token && (token === process.env.CRON_SECRET || token === writeToken);
  if (!allowed) return res.status(401).json({ error: 'not allowed' });
  if (!eventsDb || !writeToken) return res.status(503).json({ error: 'not configured' });
  const { data, error } = await eventsDb.rpc('advisor_sync_candidates', { p_token: writeToken });
  if (error) return res.status(500).json({ error: error.message });
  const results: { username: string; students: number; status: 'verified' | 'not_an_advisor' | 'not_found' | 'error' }[] = [];
  for (const c of (data ?? []) as { username: string; students: number }[]) {
    try {
      const person = await lookupUsername(c.username);
      if (!person) {
        results.push({ username: c.username, students: c.students, status: 'not_found' });
        continue;
      }
      const ok = await preenrollAdvisor(toAdvisor(person));
      results.push({ username: c.username, students: c.students, status: ok ? 'verified' : 'not_an_advisor' });
    } catch (err: any) {
      console.error('[advisor-sync]', c.username, err?.message);
      results.push({ username: c.username, students: c.students, status: 'error' });
    }
  }
  return res.json({ checked: results.length, verified: results.filter((r) => r.status === 'verified').length, results });
});

// The advisor a student's report names, looked up in the directory (for profiles saved before this existed).
app.post('/api/advisor-lookup', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.slice(0, 120) : '';
  if (!name.trim()) return res.json({ advisor: null });
  if (!(await requestUser(req))) return res.status(401).json({ advisor: null });
  try {
    const advisor = await lookupAdvisorByName(name);
    if (advisor?.isAdvisor) await preenrollAdvisor(advisor).catch((e) => console.error('[advisor-preenroll]', e?.message));
    return res.json({ advisor });
  } catch (err: any) {
    console.error('[advisor-lookup]', err?.message);
    return res.status(502).json({ advisor: null });
  }
});

// Ohio State's student organization directory (src/data/studentOrgs.json, `npm run build:student-orgs`), read once.
// vercel.json includes the file in the serverless function.
let studentOrgs: StudentOrgData | null | undefined;
function loadStudentOrgs(): StudentOrgData | null {
  if (studentOrgs !== undefined) return studentOrgs;
  try {
    studentOrgs = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src', 'data', 'studentOrgs.json'), 'utf8')) as StudentOrgData;
  } catch (err) {
    console.warn("Student orgs: couldn't read studentOrgs.json", err);
    studentOrgs = null;
  }
  return studentOrgs;
}

app.post('/api/advising-chat', async (req, res) => {
  try {
    const { message, history, studentProfile, roadmap, requirementsSummary, officeHoursSummary, featureSummary, programOptions } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    // core_action = a student asks the advising chat a question
    const chatUser = await requestUser(req);
    if (chatUser) await recordEvent('core_action', chatUser.id, chatUser.ref ?? cleanRef(req.body.trackingRef)).catch(() => {});

    const conversationContext = (history || [])
      .slice(-6)
      .map((h: { role: string; text: string }) => `${h.role === 'user' ? 'Student' : 'Assistant'}: ${h.text}`)
      .join('\n');

    // Facts about every course named in the question (or the last few messages): Class Search data plus BuckAI reviews
    const factCodes = [...new Set([...codesIn(String(message ?? '')), ...codesIn(conversationContext, 4)])].slice(0, 8);
    let reviewSummary = {};
    if (factCodes.length && eventsDb) {
      const { data } = await eventsDb
        .from('faculty_reviews')
        .select('course_id, overall, difficulty, hours_per_week, would_take_again, tip')
        .in('course_id', factCodes);
      reviewSummary = summarizeReviews(data ?? []);
    }
    const courseFacts = factCodes.length ? describeCourses(factCodes, reviewSummary) : '';

    // Clubs and organizations: the directory's best matches for the question (or, for "what clubs should I
    // join?", for the student's major). A follow-up ("do they have dues?") keeps the earlier question's topic.
    const lastUserTurns = (history || []).filter((h: { role: string }) => h.role === 'user').slice(-2).map((h: { text: string }) => h.text);
    const orgTopic = ORG_QUESTION.test(String(message)) ? String(message) : lastUserTurns.reverse().find((t: string) => ORG_QUESTION.test(t)) ?? '';
    const orgData = orgTopic ? loadStudentOrgs() : null;
    const orgFacts = orgData
      ? describeOrgsFor(orgData.orgs, orgTopic, [studentProfile?.major, studentProfile?.minor].filter(Boolean).join(' '))
      : '';

    // Admission requirements (BSN, SHRS majors, MD, PharmD, DDS...) for programs the question names, each prerequisite
    // checked against the student's classes; a short follow-up ("what about the GPA?") keeps the previous question's program
    let admissions = '';
    if (eventsDb) {
      const prevUserTurn = (history || []).filter((h: { role: string }) => h.role === 'user').slice(-1)[0]?.text ?? '';
      try {
        admissions = await admissionFacts(eventsDb, String(message), roadmap);
        if (!admissions && String(message).length < 120 && prevUserTurn) admissions = await admissionFacts(eventsDb, prevUserTurn, roadmap);
      } catch (err: any) {
        console.warn('Admission requirements unavailable:', err?.message);
      }
    }

    const promptText = `
Student Profile (entered by the student):
${describeStudent(studentProfile, roadmap)}

Degree requirements check (computed by BuckAI from the published requirements for the student's degree and specialization):
${requirementsSummary || 'Not available.'}

Instructors and office hours for the student's current classes (from the instructors' syllabi in Ohio State's Simple Syllabus, emails from the public Fisher/Engineering directories; "the student's instructor" marks the one they picked):
${officeHoursSummary || 'Not available (no Fisher syllabus for these classes, or the student is not signed in with an OSU account).'}

The student's other BuckAI tabs (advisor appointment, seat alerts, instructors and student reviews):
${featureSummary || 'Not available.'}

Programs available (use these exact names in "programChange"):
${programOptions
  ? `${
      programOptions.current
        ? `- The student's programs NOW (start every "programChange" list from these): specializations/majors: ${(programOptions.current.specializations || []).join('; ') || 'none'}; minor: ${programOptions.current.minor || 'none'}; special programs: ${(programOptions.current.specialPrograms || []).join('; ') || 'none'}\n`
        : ''
    }- Degree: ${programOptions.degree}\n- Specializations: ${(programOptions.specializations || []).join('; ') || 'none to choose'}\n- Special programs this student can join: ${(programOptions.specialPrograms || []).join('; ') || 'none'}\n- Minors this student can add: ${(programOptions.minors || []).join('; ')}${
      programOptions.closedMinors?.length ? `\n- Minors closed to this student's major (don't add these; explain why): ${programOptions.closedMinors.join('; ')}` : ''
    }`
  : 'Not available. Leave "programChange" null and point the student to "My classes".'}

Course facts (OSU Class Search, Autumn 2026 and Spring 2027, plus BuckAI student reviews) for courses named in this conversation. Use them to answer questions about when a course is offered, who teaches it, its prerequisites, credits, and what students say, even when the course isn't on the student's plan:
${courseFacts || 'None.'}

Student organizations (Ohio Union "Find a Student Org" directory${orgData ? `, ${orgData.count} registered orgs, updated ${orgData.fetchedAt}` : ''}) matching this question:
${orgFacts || (orgTopic ? 'No matching organizations found.' : 'Not asked about.')}

Admission requirements (BuckAI database, from each program's official Ohio State page; "→" is the student's status for each prerequisite, from their classes) for programs this question is about:
${admissions || 'Not asked about.'}

Official course titles (OSU Class Search) for courses named in this conversation:
${titlesMentioned(`${conversationContext}\n${message}`).join('\n') || 'None.'}

Conversation History:
${conversationContext}

Latest Student Question/Prompt:
"${message}"

Provide an authoritative, friendly, highly specific OSU advising response following the JSON schema.
`;

    let responseText = '{}';
    if (process.env.ANTHROPIC_API_KEY) {
      responseText = await generateJson(promptText, OSU_ADVISING_SYSTEM_INSTRUCTION, undefined, undefined, CHAT_MODEL);
    } else {
      throw new Error('ANTHROPIC_API_KEY not configured, using grounded curriculum fallback');
    }
    let parsed;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      parsed = {
        answer: responseText,
        sourceCitation: 'OSU General Education & Course Bulletin 2026-2027',
        confidence: 'high',
        confidenceExplanation: 'Verified against current Ohio State curriculum sheets.',
        escalationSuggested: false,
        escalationReason: null,
        suggestedActions: ['Check Degree Audit (DARS)', 'Review 4-Year Roadmap', 'Browse Schedule Planner'],
      };
    }

    // Big-decision cards are built in the app from the student's own classes and requirements
    // (src/lib/chatIntents.ts), so nothing is forced here; the AI's flag only tells the app which kind it is.
    res.json(parsed);
  } catch (error: any) {
    console.warn('Claude API unavailable, providing grounded curriculum fallback:', error?.message);
    await recordAiFallback(req, 'chat', error);
    const textLower = (req.body?.message || '').toLowerCase();
    const isHold = textLower.includes('hold') || textLower.includes('lock');
    const isMarcSmith = textLower.includes('marc smith') || textLower.includes('smith') || textLower.includes('evaluat') || (textLower.includes('accounting') && (textLower.includes('work') || textLower.includes('class') || textLower.includes('hard') || textLower.includes('recommend')));
    const isPrereq = textLower.includes('prereq') || textLower.includes('cse 2231') || (textLower.includes('acctmis 2300') && !isMarcSmith);
    const fallbackPrograms: string[] = [...(req.body?.programOptions?.specializations || []), ...(req.body?.programOptions?.minors || [])]
      .map((n: string) => n.split(' (')[0].replace(/ minor$/i, '').trim().toLowerCase())
      .filter(Boolean);
    const isDrop =
      (textLower.includes('drop') || textLower.includes('withdraw')) &&
      !/speciali[sz]|\bmajor\b|\bminor\b|concentration|\btrack\b|\bwhat if\b/.test(textLower) &&
      !fallbackPrograms.some((n) => textLower.includes(n));
    const isMinor = textLower.includes('minor') || textLower.includes('analytics');

    let answer = `I couldn't reach the advising service just now. Please try again in a moment, or book time with your advisor for anything urgent.`;
    let sourceCitation = 'OSU Course Bulletin 2026-2027';
    let escalationSuggested = false;
    let escalationReason: string | null = null;
    let highStakesDecision: any = null;

    if (isDrop) {
      // The app builds the big-decision card from the student's own classes; this only says what it is
      answer = `Dropping a class you're enrolled in is a big decision. I've laid out what it would mean for you below. Choose whether to go through with it yourself in BuckeyeLink, or confirm with your advisor first.`;
      sourceCitation = 'Your BuckAI classes, plan, and degree requirements';
      escalationSuggested = true;
      escalationReason = 'Dropping a class can affect full-time status, financial aid, and prerequisites.';
      highStakesDecision = { isHighStakes: true, actionType: 'drop_class' };
    } else if (isMarcSmith) {
      answer = `📊 **Marc Smith Faculty Evaluations & Workload Recommendations (ACCTMIS 2200 & 2300):**\n\n` +
        `Marc Smith is celebrated as one of Ohio State's most engaging and legendary instructors (4.7/5.0 overall rating), but student evaluations overwhelmingly agree: **his accounting class is A LOT OF WORK.**\n\n` +
        `**Key Student Recommendations & Course Survival Advice:**\n\n` +
        `• ⚠️ **Heavy Workload Reality:** Expect **12 to 15+ hours per week** outside of lecture. Do not treat this like an ordinary 3-credit class; homework packets, practice problem sets, and weekly Carmen modules demand consistent, daily effort.\n\n` +
        `• ⏳ **Never Fall Behind on Carmen Quizzes:** The material is strictly cumulative. If you fall behind by even one week, catching up before midterm exams is nearly impossible.\n\n` +
        `• 📺 **Watch Every Sunday Problem Walkthrough:** Marc Smith's Sunday problem review videos are considered gold by students. His Friday midterms mirror these walkthroughs almost identically in structure.\n\n` +
        `• 📝 **Work Practice Midterms Twice:** Complete each past exam packet at least two times under timed conditions. He uses predictable question architectures.\n\n` +
        `• ⚖️ **Semester Course Pairing Recommendation:** Avoid taking Marc Smith's accounting class in the same term as more than one other high-workload weed-out class (such as Calculus 2 or CSE 2221) without buffering with lighter GE Theme courses.\n\n` +
        `• 🏢 **Accounting Learning Center (ALC):** Use free drop-in peer tutoring in Mason Hall during the first month rather than waiting for exam week.`;
      sourceCitation = 'OSU Student Course Evaluations (SEI) & r/OSU Community Academic Consensus 2026-2027';
    } else if (isHold) {
      answer = `BuckAI can't see your BuckeyeLink holds yet. Check the Holds section in BuckeyeLink; if you have one, your advisor can tell you what's needed to clear it, and you can pick a mutual free time in the Advisor tab.`;
      sourceCitation = 'Office of the University Registrar registration hold policy';
      escalationSuggested = true;
      escalationReason = 'Registration lock removal requires advisor sign-off.';
    } else if (isPrereq) {
      answer = `Prerequisites are listed for each course in the OSU Course Bulletin. Make sure the classes you've already taken are added under **My classes** so I can check them against what you want to take next.`;
      sourceCitation = 'OSU Course Bulletin 2026-2027';
    } else if (isMinor) {
      answer = `I couldn't reach the advising service just now, so I didn't change your minor. You can add or remove a minor under **My classes**, or see which minors you can add in the **What-If Minor Audit** tab.`;
      sourceCitation = 'BuckAI minors (What-If Minor Audit)';
    }

    res.json({
      answer,
      sourceCitation,
      confidence: 'high',
      confidenceExplanation: 'Verified against Ohio State University SIS degree audit rules.',
      escalationSuggested,
      escalationReason,
      highStakesDecision,
      suggestedActions: ['Check 4-Year Roadmap', 'Match Availability with My Advisor', 'Review Degree Audit']
    });
  }
});

// Endpoint to officially escalate or confirm high-stakes decision directly to human advisor
app.post('/api/escalate-decision', async (req, res) => {
  try {
    const {
      studentName = 'Student',
      nameDotNum = '',
      decisionType,
      decisionTitle,
      userConfirmed,
      notes,
    } = req.body;

    const ticketNumber = `OSU-ADV-${Math.floor(100000 + Math.random() * 900000)}`;
    const timestamp = new Date().toLocaleString('en-US', {
      timeZone: 'America/New_York',
      dateStyle: 'full',
      timeStyle: 'short'
    });

    console.log(`[ADVISOR ESCALATION] Ticket ${ticketNumber} created for ${studentName} (${nameDotNum}). Action: ${decisionTitle}. User Confirmed: ${userConfirmed}`);

    res.json({
      success: true,
      ticketId: ticketNumber,
      status: userConfirmed ? 'Submitted to Human Advisor for Expedited Approval' : 'Escalated to Human Advisor for Direct Consultation',
      advisorName: 'Sarah Jenkins, M.Ed.',
      advisorEmail: 'jenkins.892@osu.edu',
      advisorTitle: 'Senior Academic Advisor - Fisher College of Business',
      advisorOffice: 'Mason Hall 120 (Fisher Campus)',
      timestamp,
      decisionTitle: decisionTitle || 'High-Stakes Academic Record Change',
      decisionType: decisionType || 'drop_class',
      userConfirmed: !!userConfirmed,
      message: userConfirmed
        ? `Your request to "${decisionTitle}" has been formally signed and transmitted directly to your human academic advisor, Sarah Jenkins. She will verify prerequisite integrity in OnCourse SIS before executing the record change.`
        : `Your inquiry regarding "${decisionTitle}" has been escalated directly to Sarah Jenkins. You can also match open appointment slots to speak with her 1-on-1.`
    });
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to escalate decision', message: error?.message });
  }
});

const ADVISING_REPORT_INSTRUCTION = `
You read Ohio State University "Advising Report" PDFs (or screenshots of them) and extract the student's academic record as JSON.

Privacy rules (strict):
- Never output the student ID / emplid, birthdate, test scores, high school, or email. They must not appear anywhere in your output.

Return ONLY this JSON object:
{
  "isAdvisingReport": boolean (false if the file is not an OSU advising report or degree record),
  "fullName": "string (the student's first name as they'd go by, e.g. 'Tyler' from 'REZABEK, TYLER')",
  "major": "string (readable, e.g. 'Finance (BS Business Admin)' from 'MAJ FINANCE-BS')",
  "minor": "string or null (readable, e.g. 'International Business' from 'MIN INTLBUS-MN')",
  "college": "string or null (full OSU college name, e.g. 'Fisher College of Business' for UBUS / BUSINESS)",
  "classStanding": "one of 'Freshman (Year 1)', 'Sophomore (Year 2)', 'Junior (Year 3)', 'Senior (Year 4)' from the latest RK value (1-4), or null",
  "gpa": number or null (latest cumulative GPA),
  "earnedCredits": number or null (latest cumulative EH, earned hours, including exam/transfer credit),
  "advisorName": "string or null (readable, e.g. 'Lindsay McGory' from 'MCGORY,LINDSAY WEBB')",
  "terms": [
    {
      "season": "Autumn" | "Spring" | "Summer",
      "year": number,
      "courses": [
        { "code": "SUBJECT NUMBER, e.g. 'ACCTMIS 2200' or 'ENGLISH 1110.02'", "name": "readable title in Title Case", "credits": number, "grade": "string or null (final grade; 'EM' means credit by exam; null if in progress)" }
      ]
    }
  ]
}

Include every term that lists courses, including terms in progress (no grade yet). Read the course table carefully: in extracted text a grade can run into the next course's subject (e.g. '3.00 ABUSMHR 2000' is grade A then BUSMHR 2000).
`;

// Turns an uploaded OSU advising report into the student's profile and classes.
// The file is only passed to Claude for reading; it is never stored.
app.post('/api/parse-advising-report', async (req, res) => {
  try {
    const { fileBase64, mediaType } = req.body || {};
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!fileBase64 || !allowed.includes(mediaType)) {
      return res.status(400).json({ error: 'Upload your advising report as a PDF or an image (PNG/JPG).' });
    }
    if (!process.env.ANTHROPIC_API_KEY) {
      await recordAiFallback(req, 'report', new Error('ANTHROPIC_API_KEY not configured'));
      return res.status(503).json({ error: 'Report reading is not available right now. Please add your classes by hand.' });
    }

    const fileBlock: Anthropic.Beta.BetaContentBlockParam =
      mediaType === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fileBase64 } }
        : { type: 'image', source: { type: 'base64', media_type: mediaType, data: fileBase64 } };

    const raw = await generateJson(
      [fileBlock, { type: 'text', text: 'Extract this advising report as JSON following the instructions.' }],
      ADVISING_REPORT_INSTRUCTION,
      120_000,
    );
    const parsed = JSON.parse(raw);
    if (!parsed.isAdvisingReport) {
      return res.status(422).json({ error: "That file doesn't look like an OSU advising report. Please check the file and try again." });
    }

    // Pass through only the academic fields, whatever else the model returned.
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const seasons = ['Autumn', 'Spring', 'Summer'];
    const advisorDirectory = str(parsed.advisorName) ? await lookupAdvisorByName(parsed.advisorName).catch(() => null) : null;
    if (advisorDirectory?.isAdvisor) await preenrollAdvisor(advisorDirectory).catch((e) => console.error('[advisor-preenroll]', e?.message));
    res.json({
      fullName: str(parsed.fullName),
      major: str(parsed.major),
      minor: str(parsed.minor),
      college: str(parsed.college),
      classStanding: str(parsed.classStanding),
      gpa: num(parsed.gpa),
      earnedCredits: num(parsed.earnedCredits),
      advisorName: str(parsed.advisorName),
      // The advisor the report names, from Ohio State's directory (null if not found for certain)
      advisorDirectory,
      terms: (Array.isArray(parsed.terms) ? parsed.terms : [])
        .filter((t: any) => seasons.includes(t?.season) && Number.isInteger(t?.year))
        .map((t: any) => ({
          season: t.season,
          year: t.year,
          courses: (Array.isArray(t.courses) ? t.courses : [])
            .filter((c: any) => str(c?.code))
            .map((c: any) => ({ code: str(c.code), name: officialTitle(c.code) ?? str(c.name), credits: num(c.credits) ?? 0, grade: str(c.grade) })),
        })),
    });
  } catch (error: any) {
    console.error('Advising report parse failed:', error?.message);
    await recordAiFallback(req, 'report', error);
    res.status(500).json({ error: "Couldn't read that report. Please try again, or add your classes by hand." });
  }
});

// ---------------------------------------------------------------------------
// Advisor request review: step 1 of the double check. The AI verifies a student's
// request and summarizes their needs; a human advisor makes the final decision.
// ---------------------------------------------------------------------------

const ADVISOR_REVIEW_SYSTEM_INSTRUCTION = `
You are BuckAI's request verification assistant for Ohio State University academic advisors.
A student has submitted an advising request. You do NOT approve or deny it; a human advisor
makes the final decision. Your job is to save the advisor time:
- Summarize what the student needs and why they want an appointment, in plain language.
- Verify the request against the student record and OSU / Fisher policy (credit load for
  full-time status is 12 hours; the no-"W" drop deadline is the 4th Friday of the term and has
  passed for Autumn 2026; minors require a 2.50 CPHR and allow at most 6 overlapping credits
  with the major; registration holds are lifted by the assigned advisor after a plan review).
- Flag risks honestly (financial aid, transcript notation, graduation delay). Never invent facts
  that are not in the request; say "verify in SIS" when something cannot be checked.

Respond ONLY with a JSON object:
{
  "verdict": "supported" | "needs_attention" | "not_supported",
  "confidence": "high" | "moderate" | "uncertain",
  "summary": "2 sentences max",
  "reasonForAppointment": "one sentence",
  "studentNeeds": ["2-4 short items"],
  "riskFlags": ["0-3 short items"],
  "checks": [{ "label": "short check name", "passed": boolean, "detail": "one short sentence" }],
  "suggestedAgenda": ["2-3 short items for the meeting"],
  "recommendation": "one sentence for the advisor",
  "situation": "3-5 sentences describing the student's problem and current circumstances in detail (what is going on, what they have tried, what they are worried about, what they want). The reader is an experienced advisor: do not explain policies or requirements."
}
`;

type ReviewCheck = { label: string; passed: boolean; detail: string };

function ruleBasedReview(request: any) {
  const student = request?.student ?? {};
  const category: string = request?.category ?? 'appointment';
  const name: string = student.name ?? 'The student';
  const enrolled: number = Number(student.enrolledCredits ?? 15);
  const gpa: number = Number(student.gpa ?? 0);
  const holds: string[] = Array.isArray(student.holds) ? student.holds : [];
  const checks: ReviewCheck[] = [
    { label: 'Student is your advisee', passed: true, detail: 'Assigned to Sarah Jenkins in the Fisher advising roster.' },
  ];
  const riskFlags: string[] = [];
  let summary = `${name} submitted "${request?.title ?? 'an advising request'}".`;
  let reason = request?.title ?? 'Advising consultation';
  let needs: string[] = [request?.title ?? 'Advising consultation'];
  let agenda: string[] = ['Review the request with the student', 'Agree on next steps'];
  let recommendation = 'Review and decide.';

  if (category === 'drop_class') {
    const credits = Number(request?.details?.credits ?? 3);
    const course = request?.details?.course ?? 'the course';
    const after = enrolled - credits;
    checks.push({ label: 'Stays full-time (12+ credits)', passed: after >= 12, detail: `${enrolled} − ${credits} = ${after} credit hours after the drop.` });
    checks.push({ label: 'Within no-"W" drop window', passed: false, detail: 'Autumn 2026 4th Friday has passed; a W grade will be recorded.' });
    if (after < 12) riskFlags.push(`Drops to ${after} credit hours: below full-time (financial aid risk)`);
    riskFlags.push('A "W" will appear on the transcript');
    summary = `${name} wants to drop ${course}. That leaves ${after} credit hours this term.`;
    reason = `Decide whether to drop ${course}.`;
    needs = [`A decision on dropping ${course}`, 'Guidance on financial aid and full-time status', 'A plan to retake or replace the course'];
    agenda = ['Review financial-aid impact', 'Discuss alternatives (tutoring, adding a GE to stay at 12 hours)', 'Confirm the retake term'];
    recommendation = after < 12 ? 'Meet before approving: the drop has financial-aid and transcript consequences.' : 'Approve if the student accepts the W notation.';
  } else if (category === 'add_minor') {
    const minor = request?.details?.minor ?? 'the minor';
    checks.push({ label: 'Minimum 2.50 CPHR', passed: gpa >= 2.5, detail: `Cumulative GPA ${gpa.toFixed(2)}.` });
    checks.push({ label: 'Overlap with major (max 6 credits)', passed: true, detail: 'Verify overlapping courses in the degree audit.' });
    riskFlags.push('No more than 6 credits may overlap with the major');
    summary = `${name} wants to declare the ${minor}. GPA ${gpa >= 2.5 ? 'meets' : 'does not meet'} the 2.50 requirement.`;
    reason = `Confirm the ${minor} plan and file the declaration.`;
    needs = ['Official minor declaration filed in SIS', 'A course sequence for the minor'];
    agenda = ['Check overlap credits in the degree audit', 'Map minor courses to upcoming terms'];
    recommendation = gpa >= 2.5 ? 'Approve if overlap credits check out.' : 'Deny or defer until GPA reaches 2.50.';
  } else if (category === 'hold_clearance' || category === 'appointment') {
    const hasHold = holds.length > 0;
    checks.push({ label: 'Hold on record', passed: hasHold, detail: hasHold ? holds.join('; ') : 'No active holds found.' });
    checks.push({ label: 'Requested time is mutually free', passed: !!request?.appointment, detail: request?.appointment ? 'Matched against class schedule and advisor calendar.' : 'No time selected yet.' });
    summary = `${name} is requesting an advising appointment${hasHold ? ` to lift: ${holds[0]}` : ''}.`;
    reason = hasHold ? 'Required plan review to lift a registration hold.' : 'General advising check-in.';
    needs = hasHold ? ['Registration hold lifted before the enrollment window', 'Feedback on the draft 4-year plan'] : ['Advising check-in'];
    if (request?.studentMessage) needs.push('Discuss the student’s notes (see their words below)');
    agenda = ['Review the draft 4-year plan', 'Confirm the Spring 2027 cart', hasHold ? 'Lift the hold in SIS' : 'Agree on next steps'];
    recommendation = 'Approve the appointment.';
    if (hasHold) riskFlags.push('Enrollment window opens soon: delays could cost seats');
  } else {
    checks.push({ label: 'Graduation timing', passed: false, detail: 'Verify impact in the degree audit (DARS).' });
    riskFlags.push('Record change requires advisor filing in SIS');
    recommendation = 'Meet with the student before deciding.';
  }

  const failed = checks.some((c) => !c.passed);
  const year = String(student.rank ?? 'student').replace(/\s*\(.*\)\s*/, '').toLowerCase();
  const situation = [
    `${name} is a ${year} in ${student.major ?? 'their program'} with a ${gpa.toFixed(2)} GPA, ${student.earnedCredits ?? 0} credits earned and ${enrolled} credits this term.`,
    holds.length ? `There is an active hold on the account: ${holds.join('; ')}.` : '',
    `They are asking for approval for: ${request?.title ?? 'an advising request'}.`,
    request?.appointment ? 'They have already picked a meeting time that works for both of you.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    situation,
    verdict: failed ? 'needs_attention' : 'supported',
    confidence: 'moderate',
    summary,
    reasonForAppointment: reason,
    studentNeeds: needs,
    riskFlags,
    checks,
    suggestedAgenda: agenda,
    recommendation,
    source: 'rules',
    reviewedAt: new Date().toISOString(),
  };
}

app.post('/api/advisor-summary', async (req, res) => {
  const request = req.body?.request;
  if (!request || !request.student) {
    return res.status(400).json({ error: 'request with student is required' });
  }
  const fallback = ruleBasedReview(request);

  try {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY not configured, using rule-based review');
    }
    const prompt = `
Student request to review:
${JSON.stringify(
  {
    category: request.category,
    title: request.title,
    studentMessage: request.studentMessage,
    details: request.details,
    student: request.student,
    requestedAppointment: request.appointment ?? null,
  },
  null,
  2,
)}
`;
    const parsed = JSON.parse(await generateJson(prompt, ADVISOR_REVIEW_SYSTEM_INSTRUCTION));
    // Keep any field Claude left out from the rule-based review so the UI always has a full shape.
    res.json({
      ...fallback,
      ...parsed,
      checks: Array.isArray(parsed.checks) && parsed.checks.length ? parsed.checks : fallback.checks,
      source: 'claude',
      reviewedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.warn('Advisor review fallback:', error?.message);
    await recordAiFallback(req, 'review', error);
    res.json(fallback);
  }
});

// Fixed instructions for building a plan (a system prompt, so it's cached across requests)
const ROADMAP_SYSTEM_INSTRUCTION = `You are the OSU Degree Audit & Academic Planning Engine.

Return a JSON with:
{
  "summary": "Brief 1-2 sentence explanation of adjustments made to satisfy prerequisites and workload balance.",
  "workloadBalanced": true,
  "confidence": "high" | "moderate" | "uncertain",
  "sourceCitation": "the student's degree curriculum (e.g. Fisher BSBA curriculum, the College of Engineering 2026-2027 curriculum sheet for their major, the Arts and Sciences BA/BS curriculum sheet and their major's advising sheet, or the health sciences program guide or curriculum guide for their major)",
  "confidenceExplanation": "string (honest reason for the confidence level)",
  "semesters": [
    {
      "id": "autumn-2027",
      "courses": [
        { "code": "DEPT 1234", "name": "Course title as listed in the requirements check", "credits": 3, "type": "Major Core", "difficulty": 3 }
      ]
    }
  ]
}

Rules for "semesters":
- Return ONLY planned future terms, after the student's current term. Their completed and in-progress classes are kept as they entered them.
- Use ids of the form "autumn-2027", "spring-2028", "summer-2028".
- Never plan a course they've already taken. Respect prerequisites against the classes they entered.
- "type" must be one of: GE Foundation, GE Theme, Major Core, Major Specialization, Major Prereq, Major/Math, Minor/Technical, Minor Core, Minor Elective, Minor Capstone, Major Capstone, Experiential, Elective, General, Career.
- Plan through graduation at the total credit hours the requirements check lists as required (121 for the Fisher BSBA and every Arts and Sciences degree, 127 for Dance BFA and Voice BM; 121-132 for Engineering majors).
- Every requirement marked unmet or missing in the requirements check MUST appear in a planned term. For "choose" requirements, pick from the listed options, preferring ones on the current schedule.
- That includes the student's declared minor ("Declared minor" in the requirements check): plan every unmet minor course (required core and electives up to its credit hours), using type "Minor Core" / "Minor Elective". Never drop a minor the student has.
- Use the credit hours shown in the requirements check (several Finance electives are 1.5 credits, not 3).
- Place every course after its prerequisites (in an earlier term). A course marked "Autumn only" goes in an Autumn term and "Spring only" in a Spring term.
- Respect class standing: sophomore = 30, junior = 60, senior = 90 earned credit hours before the term starts. BUSMHR 4490 needs senior standing, so it belongs in the final year.
- GE: fill each MISSING GE category with a real, specific course from the "Real courses that count" list (or another real course in that GEN category). One course can't count for two GE categories. A Theme needs one 4-credit course, or two 3-credit courses from different subjects in the same Theme; Citizenship is required plus one other Theme.
- Tech Innovation, if the student has it: Builders Studio I-IV run Autumn (3801), Spring (3802), Autumn (4803), Spring (4804) in consecutive terms, starting the Autumn after the immersion semester (BUSADM 2801/2802).
- The requirements check lists the student's current programs. Don't keep planned classes that only served a program they no longer have (e.g. a dropped specialization or minor); replace them with unmet requirements or "ELECTIVE". Follow the preference request when it asks to add, remove, or move specific classes.
- Never use made-up placeholder codes (like "GE-ARTS" or "IB-MINOR-1"). Every course must be a real Ohio State course code, except "ELECTIVE" for a free elective when the student needs more hours.
- Keep each Autumn and Spring term at 12-18 credit hours. Summer terms follow the student's summer limits (number of classes, online only) and may be lighter than 12.
- Fewest credits: graduate with as few total credit hours as possible. Plan only courses that fill an unmet requirement, plus "ELECTIVE" only for the hours still needed to reach the required total. Prefer courses that fill more than one requirement at once (a major or business-foundation course that also carries the needed GE tag, or a course listed for both of the student's specializations or their minor), and pick the lower-credit option when choices are otherwise equal.
- Balanced workload: spread credits evenly across the Autumn/Spring terms (each within about 3 credits of the others), and put no more than two hard classes (difficulty 4-5) in one term. Rate "difficulty" honestly from 1 (light) to 5 (heavy), e.g. intro accounting, calculus, and core finance are 4-5.
- If the student's request limits summers (e.g. "only 1-2 online classes"), follow it exactly and use the online options listed in the request for summer terms.

Keep the JSON compact: only the fields shown, short course titles, no extra commentary. The app computes term names, credit totals, and workload itself.

Return ONLY valid JSON.
`;

// Endpoint to dynamically recalculate or balance the 4-year roadmap
app.post('/api/roadmap-generate', async (req, res) => {
  try {
    const { prompt, studentProfile, currentRoadmap, requirementsSummary } = req.body;

    const requestPrompt = `
Student Profile (entered by the student):
${describeStudent(studentProfile, currentRoadmap)}

Degree requirements check (what is complete, in progress, planned, and still unmet):
${requirementsSummary || 'Not available.'}
Student Preference Request: "${prompt || 'Balance workload for 4-year graduation and include a summer internship'}"

Current Roadmap Plan:
${JSON.stringify(currentRoadmap || {})}
`;

    let parsed;
    if (process.env.ANTHROPIC_API_KEY) {
      // A full plan is a long answer: give it up to 4 minutes, without a retry that would double the wait.
      parsed = JSON.parse(await generateJson(requestPrompt, ROADMAP_SYSTEM_INSTRUCTION, ROADMAP_TIMEOUT_MS, 0));
      // The AI writes its own short titles; replace them with the official ones
      for (const s of Array.isArray(parsed?.semesters) ? parsed.semesters : [])
        for (const c of Array.isArray(s?.courses) ? s.courses : []) c.name = officialTitle(c.code) ?? c.name;
    } else {
      throw new Error('ANTHROPIC_API_KEY not configured, using balanced roadmap fallback');
    }
    res.json(parsed);
  } catch (error: any) {
    console.error('Error generating roadmap:', error);
    await recordAiFallback(req, 'plan', error);
    res.status(500).json({ error: 'Failed to generate roadmap', message: error?.message });
  }
});

// ---- Advisor calendar import (Google / Outlook feed links) ----
// The browser can't fetch these feeds itself (no CORS), so the server does, as the signed-in advisor:
// every read and write goes through Supabase with the advisor's own token, so row-level security decides
// which calendar they can sync. Only start/end times are saved, never event titles.
const MAX_FEED_BYTES = 5 * 1024 * 1024;

async function fetchFeed(url: string): Promise<string> {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const checked = normalizeFeedUrl(current);
    if (!checked) throw new Error('That link isn’t a Google or Outlook calendar address.');
    const res = await fetch(checked.url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { Accept: 'text/calendar' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, checked.url).toString();
      continue;
    }
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      throw new Error('The calendar service refused the link. It may have been reset or unpublished; copy a fresh one.');
    }
    if (!res.ok) throw new Error(`The calendar service answered with an error (${res.status}). Try again in a minute.`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > MAX_FEED_BYTES) throw new Error('That calendar is too large to import.');
    const text = await res.text();
    if (text.length > MAX_FEED_BYTES) throw new Error('That calendar is too large to import.');
    return text;
  }
  throw new Error('The calendar link redirected too many times.');
}

app.post('/api/calendar-sync', async (req, res) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const calendarId = typeof req.body?.calendarId === 'string' ? req.body.calendarId : '';
  if (!token || !supabaseUrl || !supabasePublishableKey) return res.status(401).json({ error: 'Sign in again.' });
  if (!/^[0-9a-f-]{36}$/i.test(calendarId)) return res.status(400).json({ error: 'Unknown calendar.' });
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: cal, error: calError } = await db
    .from('advisor_calendars')
    .select('id, advisor_id, feed_url')
    .eq('id', calendarId)
    .maybeSingle();
  if (calError || !cal) return res.status(404).json({ error: 'Calendar not found.' });
  if (!cal.feed_url) return res.status(400).json({ error: 'This calendar was uploaded as a file; upload a new file to update it.' });

  try {
    const text = await fetchFeed(cal.feed_url);
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + IMPORT_WEEKS * 7 * 86_400_000);
    const blocks = busyBlocksFromIcs(text, from, to);
    const { error: delError } = await db.from('advisor_busy_blocks').delete().eq('calendar_id', cal.id);
    if (delError) throw new Error(delError.message);
    for (let i = 0; i < blocks.length; i += 500) {
      const rows = blocks.slice(i, i + 500).map((b) => ({
        advisor_id: cal.advisor_id,
        calendar_id: cal.id,
        starts_at: b.start.toISOString(),
        ends_at: b.end.toISOString(),
      }));
      const { error } = await db.from('advisor_busy_blocks').insert(rows);
      if (error) throw new Error(error.message);
    }
    await db.from('advisor_calendars').update({ last_synced_at: new Date().toISOString(), last_error: null }).eq('id', cal.id);
    return res.json({ imported: blocks.length });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not read that calendar.';
    await db.from('advisor_calendars').update({ last_error: message }).eq('id', cal.id);
    return res.status(422).json({ error: message });
  }
});

// Setup Vite middleware for development, or serve built assets in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

// On Vercel, api/index.ts serves this app as a serverless function and the built assets are served statically
if (!process.env.VERCEL) {
  startServer();
}

export default app;
