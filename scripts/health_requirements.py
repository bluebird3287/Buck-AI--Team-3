"""Health sciences colleges: undergraduate degrees, their tracks, special programs, and admission requirements as seed data.

Colleges (exact names the app uses): College of Medicine (School of Health and Rehabilitation Sciences majors), College of
Nursing, College of Public Health, College of Pharmacy, College of Dentistry.

Sources (read November 2026; each program's `source_url`):
  SHRS program guides (New GE, updated July 2026): https://u.osu.edu/hrssso/program-guides/hrs-undergraduate-programs/
    and each major's admissions page under https://hrs.osu.edu/academics/undergraduate-programs
  Nursing: https://nursing.osu.edu/degrees-programs/bachelor-science-nursing (+ pre-nursing, direct-admission,
    second-year-enrollment, rn-bsn, lpn-bsn, accelerated-bachelor-science-nursing, BSN-to-DNP, graduate-entry MSN)
  Public Health: BSPH curriculum guides effective Autumn 2026 (https://cph.osu.edu/students/undergraduate/curriculum)
  Pharmacy: https://pharmacy.osu.edu/education/undergraduate-programs/bachelor-science-pharmaceutical-sciences-bsps/bsps-curriculum,
    PharmD admissions and the Early Assurance Program pages
  Dentistry: https://dentistry.osu.edu/academics/programs/dental-hygiene-programs/entry-level-program and the DDS
    application-process page
  Medicine (MD): https://medicine.osu.edu/education/md/admissions/before-you-apply/requirements (+ deadlines, class profile)

Not undergraduate majors at Ohio State any more: Athletic Training (now the Master of Athletic Training) and Medical
Dietetics (now the Master of Dietetics and Nutrition). They are in the admissions data as graduate programs.

Titles, credits, prerequisites and offered terms come from OSU Class Search (src/data/healthFaculty.json, built with
`npm run build:health-data`, plus the ASC/Engineering/Fisher files), so course lists are mostly codes. Where a program
page doesn't publish the full list (Dental Hygiene's professional sequence, HS major electives, BSPS choice sciences),
the group is `manual` or pattern-based and says to confirm with an advisor.

Run:
  python3 scripts/health_requirements.py degree > supabase/migrations/<timestamp>_seed_health_requirements.sql
  python3 scripts/health_requirements.py minors > supabase/migrations/<timestamp>_seed_health_minors.sql
  python3 scripts/health_requirements.py admissions > supabase/migrations/<timestamp>_seed_health_admissions.sql
Each replaces only these colleges' rows (degree scope) or these admission programs (admissions scope). Don't hand-edit the SQL.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
import asc_requirements as asc  # noqa: E402
from asc_requirements import course, cs, req, pick, hours, manual, ge_groups, civic, fill  # noqa: E402
from fisher_requirements import build, group, sql  # noqa: E402

# ---------- Course catalog: add the health colleges' Class Search courses to the shared lookup ----------

DATA = os.path.join(os.path.dirname(__file__), "..", "src", "data")


def _add_health_catalog():
    for c in json.load(open(os.path.join(DATA, "healthFaculty.json")))["courses"]:
        seasons = sorted({t["term"].split(" ")[0] for t in c.get("terms", [])})
        cr = c.get("credits") or ""
        credits = float(cr) if re.fullmatch(r"\d+(\.\d+)?", cr) else (float(cr.split("-")[0]) if cr[:1].isdigit() else None)
        asc.CATALOG_COURSES.setdefault(c["id"], {"title": (c.get("title") or c["id"]).strip(), "credits": credits,
                                                 "prereq": c.get("prereq"), "seasons": seasons, "range": "-" in cr})
        asc.SCHEDULED_SUBJECTS.add(c["subject"])


_add_health_catalog()


def t(code, title, credits, **kw):
    """A course named on a program guide: Class Search's title/credits when it's scheduled, the guide's otherwise."""
    found, _ = asc.info(code.upper())
    # Variable-credit courses (practicums listed as 1-10 hours) take the hours the program guide gives
    return course(code, title=None if found else title, credits=credits if not found or found.get("range") else None, **kw)


def summer(code, title, credits, **kw):
    """A course the program schedules in summer (Class Search here covers Autumn/Spring only)."""
    return t(code, title, credits, offered=["Summer"], **kw)


MED = "College of Medicine"
NUR = "College of Nursing"
CPH = "College of Public Health"
PHR = "College of Pharmacy"
DEN = "College of Dentistry"

ENTRY = "autumn-2022"  # program guides are for New GE students (entered Autumn 2022 or later)
GE_NOTE = ("General Education (new GE) applies to students who entered Autumn 2022 or later; earlier entrants follow the GE "
           "Legacy, so confirm GE with your advisor.")


def degree(did, name, college, catalog, url, credits, groups, notes, gpa=2.0, entry_from=ENTRY, ge=True, reflection=None):
    """A degree: its own groups (ids prefixed with the degree id), plus the new GE and Civic Literacy.
    reflection: a college's own GE Reflection Seminar accepted for GENED 4001 (SHRS students take HTHRHSC 4001)."""
    gs = [g if "{p}" in g["id"] else dict(g, id="{p}-" + g["id"]) for g in groups]
    if ge:
        for g in ge_groups():
            if reflection and g["id"] == "{p}-ge-reflection":
                c = g["courses"][0]
                g = dict(g, courses=[dict(c, alternates=c["alternates"] + [reflection],
                                          notes=f"{reflection} (your college's GE Reflection Seminar) or GENED 4001; final year.")])
            gs.append(g)
        gs.append(civic(required=False))
    return {"id": did, "kind": "degree", "name": name, "college": college, "catalog": catalog, "source_url": url,
            "min_total_credits": credits, "min_gpa": gpa, "entry_from": entry_from, "notes": notes + " " + GE_NOTE,
            "groups": fill(gs, did)}


def track(tid, parent, name, url, groups, notes, catalog=None, credits=None):
    return {"id": tid, "kind": "specialization", "name": name, "parent_id": parent, "source_url": url,
            "catalog": catalog or f"{name} (current program guide)", "min_total_credits": credits, "notes": notes,
            "groups": [dict(g, id=f"{tid}-{g['id']}") for g in groups]}


# ---------- Shared prerequisite courses (SHRS program guides) ----------

MATH_1148_UP = ["MATH 1149", "MATH 1150", "MATH 1151", "MATH 1152", "MATH 1156", "MATH 1161", "MATH 1172", "MATH 1181H"]


def math1148(**kw):
    return course("MATH 1148", alternates=MATH_1148_UP, notes="MATH 1148 College Algebra or higher.", **kw)


def math_precalc(**kw):
    return course("MATH 1150", alternates=["MATH 1151", "MATH 1152", "MATH 1156", "MATH 1161", "MATH 1172", "MATH 1181H"],
                  equivalents=["MATH 1148"], notes="MATH 1150, or MATH 1148 + 1149 (both).", **kw)


def bio_1113(extra=(), note="BIOLOGY 1113.0x, or BIOLOGY 1111 + 1112 (both).", **kw):
    return course("BIOLOGY 1113", alternates=["BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H", *extra],
                  equivalents=["BIOLOGY 1111"], notes=note, **kw)


def chem_1210(**kw):
    return course("CHEM 1210", alternates=["CHEM 1610", "CHEM 1910H"], equivalents=["CHEM 1206"],
                  notes="CHEM 1210, or CHEM 1206 + 1208 (both).", **kw)


def anatomy(**kw):
    return course("ANATOMY 2300", alternates=["ANATOMY 3300", "ANATOMY 3300.01", "ANATOMY 3300.02", "EEOB 2510", "EEOB 2511"],
                  notes="ANATOMY 2300, 3300.0x, or EEOB 2510/2511.", **kw)


def physiology(alts=("PHYSIO 3200",), **kw):
    return course("EEOB 2520", alternates=list(alts), notes="Human physiology: EEOB 2520" + (" or " + "/".join(alts) if alts else "") + ".", **kw)


def micro(alts=("MICRBIO 4000.02", "MICRBIO 4100"), **kw):
    return course("MICRBIO 4000.01", alternates=list(alts), notes="MICRBIO 4000.0x" + (" or 4100" if "MICRBIO 4100" in alts else "") + ".", **kw)


SHRS_URL = "https://u.osu.edu/hrssso/program-guides/hrs-undergraduate-programs/"
SHRS_RULES = ("Admission to the professional program (usually starting autumn of year 3) is a separate, competitive application "
              "through Graduate and Professional Admissions: 2.50 cumulative GPA minimum, prerequisites with C- or higher. "
              "Graduation: 2.0 GPA overall and in the major, 30+ hours at Ohio State, enrolled in HRS courses your final semester. "
              "The degree is the BS in Health and Rehabilitation Sciences with this major. Annual background check, immunizations "
              "and possibly a drug screen are required for clinical work.")
SURVEY = req("survey", "Health and Rehabilitation Sciences Survey", [course("HTHRHSC 1100.01", grade=None, alternates=["HTHRHSC 1100"],
             notes="First year; doesn't count toward the program's credit total.")])
HRS_REFLECT = "HTHRHSC 4001"  # SHRS's GE Reflection Seminar, in place of GENED 4001


# ---------- College of Medicine: School of Health and Rehabilitation Sciences ----------

HS_URL = "https://u.osu.edu/hrssso/health-sciences-on-campus-gen/"
HS = degree("med-bs-health-sciences", "BS Health Sciences", MED,
            "Health Sciences (BS in Health and Rehabilitation Sciences), on-campus program guide updated July 2026", HS_URL, 120, [
    SURVEY,
    req("hs-prereq", "Program prerequisites (C- or higher, before the professional program)", [
        anatomy(grade="C-"), physiology(grade="C-"), math1148(grade="C-"),
    ]),
    pick("hs-sciences", "Three sciences (at least one with a lab)", 3, [
        course(c, grade="C-") for c in ("BIOLOGY 1101", "BIOLOGY 1102", "BIOLOGY 1110", "BIOLOGY 1111", "BIOLOGY 1113", "BIOLOGY 1114",
                                         "CHEM 1110", "CHEM 1206", "CHEM 1210", "CHEM 1220", "PHYSICS 1200", "PHYSICS 1201",
                                         "HUMNNTR 2410", "MICRBIO 4000.01", "MICRBIO 4100")
    ], notes="BIOLOGY 1111+1112 and CHEM 1206+1208 each count as one science only when both are taken. Pick sciences your "
             "planned graduate program requires (medicine, PA, PT, OT, dentistry...)."),
    req("hs-coreq", "Program corequisites (before graduation)", [
        course("HTHRHSC 2500", alternates=["CLAS 2010"], grade="C-", notes="Medical terminology: HTHRHSC 2500 or CLAS 2010."),
        course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C-"),
        course("STAT 1350", alternates=["STAT 1350.01", "STAT 1350.02", "STAT 1450", "STAT 1450.01", "STAT 1450.02", "STAT 2450",
                                         "STAT 2480"], grade="C-", notes="STAT 1350.0x or higher."),
        course("SOCIOL 1101", alternates=["SOCIOL 1101H", "SOCIOL 1102", "RURLSOC 1500"], grade="C-",
               notes="SOCIOL 1101, 1102, or RURLSOC 1500."),
    ]),
    req("hs-core", "Health Sciences core (professional program, years 3-4)", [
        t("HTHRHSC 3000", "Introduction to the Health Sciences Major and Career Opportunities", 1),
        t("HTHRHSC 3400", "Introduction to Health Promotion and Disease Prevention", 3),
        t("HTHRHSC 5300", "Management Principles and Human Resources for Health Care Professionals", 3),
        t("HTHRHSC 5500", "Introduction to Pathophysiology", 4),
        t("HTHRHSC 3500", "Critical Phases in Life", 3),
        t("HTHRHSC 5370", "U.S. Healthcare Policy and Delivery System", 3),
        t("HTHRHSC 4000", "Application of Ethical Decision Making in Health Care", 3),
        t("HTHRHSC 4400", "Individual Differences in Patient/Client Populations", 3),
        t("PUBHEPI 2410", "Epidemiology in Public Health", 3, alternates=["PUBHEPI 2410H"]),
        t("HTHRHSC 4300", "Contemporary Topics in Health and Society", 3),
        t("HTHRHSC 4370", "Community and Policy Influence in Health Care", 3),
        t("HTHRHSC 5900", "Health Sciences Research: Interpretation and Applications", 3),
    ]),
    hours("hs-electives", "Major electives (12 hours, incl. a patient/client and a science elective)", 12, [], pattern=r"^HTHRHSC [2-5]\d{3}",
          notes="12 hours from the HS Major Elective Sheet (hrs.osu.edu, Health Sciences curriculum tab): the sample plan includes "
                "a patient/client elective and a science elective. Some minors raise this to 15 hours; associate-degree holders "
                "are exempt. BuckAI counts HTHRHSC courses here; confirm each elective with your HS advisor."),
    manual("hs-minor", "Required minor (or for-credit certificate)",
           "Any Ohio State minor or for-credit certificate (12+ hours); major and minor courses can't overlap. Pre-med, pre-dental, "
           "pre-optometry and pre-PA students often choose the Biology minor to cover graduate prerequisites. Add the minor "
           "under My classes so BuckAI checks it too."),
], SHRS_RULES + " Applications for Spring (Oct. 1), Summer (Feb. 1; prerequisites done by the end of autumn), and Autumn "
               "(preferred Jan. 31, final May 1). First- and second-year Honors or Scholars students with a 3.0 Ohio State GPA "
               "can be directly admitted. Requires 12 core courses, 12 hours of major electives and a minor.", reflection=HRS_REFLECT)

HIMS_URL = "https://u.osu.edu/hrssso/program-guides/health-information-management-and-systems-gen/"
HIMS = degree("med-bs-hims", "BS Health Information Management and Systems", MED,
              "Health Information Management and Systems (BS in Health and Rehabilitation Sciences), program guide 2026", HIMS_URL, 123, [
    SURVEY,
    req("hims-prereq", "Program prerequisites (C- or higher, before autumn of year 3)", [
        bio_1113(extra=["BIOLOGY 1101"], note="BIOLOGY 1101, 1113.0x, or 1111 + 1112 (both).", grade="C-"),
        course("ENGLISH 1110", alternates=["ENGLISH 1110.01", "ENGLISH 1110.02", "ENGLISH 1110.03"], grade="C-"),
        math1148(grade="C-"),
        course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C-"),
        course("ACCTMIS 2000", alternates=["ACCTMIS 2200"], grade="C-"),
        anatomy(grade="C-"), physiology(grade="C-"),
        course("COMM 2131", alternates=["COMM 2110"], grade="C-"),
        course("ECON 2001.01", alternates=["ECON 2001.02", "ECON 2001.03", "ECON 2001H"], grade="C-"),
        t("HIMS 5648", "Microcomputer Applications in the Health Sciences", 2, grade="C-"),
        course("HTHRHSC 2500", grade="C-"),
        course("STAT 1450", alternates=["STAT 1450.01", "STAT 1450.02"], grade="C-"),
    ]),
    pick("hims-prereq-elective", "One prerequisite elective", 1, [course(c, grade="C-") for c in (
        "ENGLISH 3304", "ENGLISH 3305", "PUBHEPI 2410", "MICRBIO 4000.01", "MICRBIO 4010", "BIOLOGY 1114")]),
    req("hims-professional", "HIMS professional curriculum (years 3-4, in order)", [
        t("HIMS 3520", "Fundamentals of Health Information Management", 4), t("HIMS 3589", "HIM Professional Practice Experience I", 1),
        t("HIMS 5536", "Healthcare Revenue Life Cycle Management", 3), t("HIMS 5575", "Project Management", 1),
        t("HIMS 5650", "Healthcare Information Systems and Technology", 3),
        t("HIMS 5535", "Clinical Coding Performance and Management", 4), t("HIMS 5540", "Healthcare Data Management and Analysis", 3),
        t("HIMS 5545", "Fundamentals of Healthcare Law and Ethics in HIMS", 3),
        t("HIMS 5654", "Health Information Systems Analysis and Design", 4),
        t("HIMS 4645", "Leadership and Professional Development in Health Information Management", 3),
        t("HIMS 5620", "Healthcare Reimbursement Systems", 3), t("HIMS 5635", "Quality Management and Performance Improvement in Health Care", 3),
        t("HIMS 5655", "Healthcare Database Administration", 3),
        t("HIMS 4685", "Certification Review Course", 2), t("HIMS 4689", "HIM Professional Practice Experience II", 6),
        t("HIMS 5537", "Healthcare Data Trending and Analytics", 3), t("HIMS 5656", "Health Care Business Intelligence", 2),
        t("HIMS 5660", "Healthcare Financial Management", 2),
    ]),
], SHRS_RULES + " Admits once a year for autumn (Autumn 2027 deadline Jan. 31, 2027); competitive applicants are interviewed. "
               "First-year students with a 3.5 GPA and half the prerequisites done may apply early. Graduates sit for the RHIA exam.", reflection=HRS_REFLECT)

MLS_URL = "https://u.osu.edu/hrssso/certification-track-gen/"
MLS = degree("med-bs-mls", "BS Medical Laboratory Science", MED,
             "Medical Laboratory Science (BS in Health and Rehabilitation Sciences), program guides 2026", MLS_URL, 120, [
    SURVEY,
    req("mls-prereq", "Program prerequisites (C- or higher)", [
        bio_1113(grade="C-"), chem_1210(grade="C-"), course("CHEM 1220", alternates=["CHEM 1620", "CHEM 1920H"], grade="C-"),
        math1148(grade="C-"), course("HTHRHSC 2500", grade="C-"), micro(grade="C-"),
        course("STAT 1350", alternates=["STAT 1350.01", "STAT 1350.02", "STAT 1450", "STAT 1450.01", "STAT 1450.02", "STAT 2450"],
               grade="C-"),
    ]),
    pick("mls-orgo", "Organic chemistry / biochemistry sequence (both courses of one)", 2, [
        course("CHEM 2510", grade="C-"), course("BIOCHEM 4511", grade="C-"), course("BIOPHRM 3311", grade="C-"),
        course("BIOPHRM 3312", grade="C-")],
        notes="Either CHEM 2510 + BIOCHEM 4511, or BIOPHRM 3311 + 3312. Both must be done before autumn of the program's second year."),
], SHRS_RULES + " Admission weighs cumulative and science GPA, the personal statement, and prerequisites completed. "
               "Certification track: 32 seats, autumn only (deadline Jan. 31, 2027 per the program guide). Medical Science track: "
               "any term, autumn strongly recommended. MEDLBS courses are offered once a year. Pick your track below.", reflection=HRS_REFLECT)

MLS_CERT = track("med-mls-certification", "med-bs-mls", "Certification Track", MLS_URL, [
    req("prof", "MLS professional curriculum (years 3-4)", [
        t(c, c, cr) for c, cr in (("MEDLBS 4400", 1), ("MEDLBS 4405", 1), ("MEDLBS 4500", 1), ("MEDLBS 4505", 1), ("MEDLBS 5050", 5),
                                  ("MEDLBS 5055", 2), ("MEDLBS 5100", 3), ("MEDLBS 5105", 1), ("HTHRHSC 4200", 3), ("MEDLBS 5000", 3),
                                  ("MEDLBS 5005", 2), ("MEDLBS 5150", 2), ("MEDLBS 5155", 1), ("MEDLBS 5200", 3), ("MEDLBS 5205", 1),
                                  ("MEDLBS 5250", 4), ("MEDLBS 5255", 2), ("MEDLBS 5300", 5), ("MEDLBS 5305", 2), ("MEDLBS 5400", 2),
                                  ("HTHRHSC 5300", 3), ("MEDLBS 5350", 3), ("MEDLBS 5600", 1))
    ] + [t("MEDLBS 5089", "Clinical Practice in Medical Laboratory Science", 5, notes="Six-week clinical internship, final semester.")]),
], "Prepares you for the ASCP Board of Certification (MLS) exam; six-week guaranteed clinical internship in the final "
   "semester. MEDLBS 5600 is a comprehensive exam you must pass to graduate.")

MLS_SCI = track("med-mls-medical-science", "med-bs-mls", "Medical Science (Non-Certification) Track",
                "https://u.osu.edu/hrssso/medical-science-non-certification-track-gen/", [
    req("prof", "MLS courses (years 3-4)", [t(c, c, cr) for c, cr in (
        ("MEDLBS 5050", 5), ("MEDLBS 5100", 3), ("HTHRHSC 4200", 3), ("MEDLBS 5000", 3), ("MEDLBS 5150", 2), ("MEDLBS 5200", 3),
        ("MEDLBS 5250", 4), ("MEDLBS 5300", 5), ("MEDLBS 5400", 2), ("HTHRHSC 5300", 3))]),
    hours("electives", "Electives (about 26 hours)", 26, [], pattern=r"^[A-Z]{2,8} [1-5]\d{3}",
          notes="Free electives in years 3-4 (7 + 4 + 3-4 + 12 hours in the sample plan): use them for medical, dental, PA, "
                "optometry or vet school prerequisites."),
], "Lecture-only MLS courses for pre-professional students (medicine, nursing, PA, dental, vet, optometry). Doesn't qualify "
   "you for the certification exam.")

RAD_URL = "https://u.osu.edu/hrssso/program-guides/hrs-undergraduate-programs/radiologic-sciences-and-therapy/"
RAD = degree("med-bs-radsci", "BS Radiologic Sciences and Therapy", MED,
             "Radiologic Sciences and Therapy (BS in Health and Rehabilitation Sciences), program guides 2026", RAD_URL, 131, [
    SURVEY,
    req("rad-prereq", "Program prerequisites (C- or higher, by the end of spring before the program)", [
        anatomy(grade="C-"), bio_1113(grade="C-"),
        course("CHEM 1110", alternates=["CHEM 1210"], equivalents=["CHEM 1206"], grade="C-",
               notes="CHEM 1110, CHEM 1206 + 1208, or CHEM 1210."),
        course("ENGLISH 1110", alternates=["ENGLISH 1110.01", "ENGLISH 1110.02", "ENGLISH 1110.03"], grade="C-"),
        math_precalc(grade="C-"), course("HTHRHSC 2500", grade="C-"),
        t("HTHRHSC 5500", "Introduction to Pathophysiology", 4, grade="C-"),
        course("PHYSICS 1200", grade="C-"), course("PHYSICS 1201", grade="C-"),
        course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C-"),
        course("HTHRHSC 5370", alternates=["PUBHHMP 3610", "PUBHHMP 3610H"], grade="C-", notes="HTHRHSC 5370 or PUBHHMP 3610."),
    ]),
    manual("rad-observation", "8 hours of observation in your modality + CPR",
           "Eight documented hours of patient-contact observation in the modality you apply to (each modality if you apply to "
           "several), on the program's form, by the Jan. 31 deadline. An accredited CPR course is required before the program "
           "starts. At least 36 semester hours by the end of spring; 2.5 science GPA minimum."),
], SHRS_RULES + " Four tracks (pick one below): Echocardiography (132 hours), Radiation Therapy (137), Radiography (131), "
               "Sonography (136). Autumn admission only; application deadline Jan. 31. 1,600+ clinical hours. Class/lab "
               "sizes 10-20.", reflection=HRS_REFLECT)

RAD_PHYSIO = req("physio", "Human physiology (C- or higher)", [physiology(grade="C-")])
RAD_ECHO = track("med-rad-echocardiography", "med-bs-radsci", "Echocardiography",
                 "https://u.osu.edu/hrssso/program-guides/hrs-undergraduate-programs/radiologic-sciences-and-therapy/echocardiography/", [
    RAD_PHYSIO,
    req("prof", "Echocardiography professional curriculum (years 3-4)", [
        t("RADSCI 3310", "Introduction to the Radiation Sciences", 2), t("RADSCI 3486", "Diagnostic Medical Sonography Physics 1", 3),
        t("RADSCI 3730", "Fundamentals of Heart Anatomy and Echocardiography", 4), t("RADSCI 3487", "Diagnostic Medical Sonography Physics 2", 3),
        t("RADSCI 3672", "Radiologic Sectional Anatomy", 3), t("RADSCI 3740", "Cardiac Disease with Assessment of Ultrasound I", 5),
        summer("RADSCI 4530", "Quality Management in Radiologic Sciences", 3), summer("RADSCI 3789", "Cardiac Sonography Practicum I", 8),
        summer("RADSCI 3741", "Cardiac Disease with Assessment of Ultrasound II", 3),
        t("RADSCI 4325", "Administrative and Quality Management in Sonography", 2), t("RADSCI 4889", "Cardiac Sonography Practicum II", 7),
        t("RADSCI 4830", "Advanced Procedures & Techniques of Echocardiography", 3),
        t("RADSCI 4840", "Cardiac Abnormalities and Interventions with the Application of Ultrasound", 3),
        t("RADSCI 4630", "Transitions to Clinical Practice", 2), t("RADSCI 4989", "Cardiac Sonography Practicum III", 9),
    ]),
], "Cardiac sonography; 132 credit hours. Year-3 summer is in session.", credits=132)

RAD_RT = track("med-rad-radiation-therapy", "med-bs-radsci", "Radiation Therapy", "https://u.osu.edu/hrssso/radiation-therapy-gen/", [
    RAD_PHYSIO,
    req("prof", "Radiation Therapy professional curriculum (years 3-4)", [
        t("RADSCI 3289", "Radiation Therapy Practicum I", 4), t("RADSCI 3310", "Introduction to the Radiation Sciences", 2),
        t("RADSCI 3414", "Radiation Therapy Equipment and Instrumentation", 4), t("RADSCI 3573", "Applied Radiation Oncology I", 3),
        t("RADSCI 3389", "Radiation Therapy Practicum 2", 5), t("RADSCI 3471", "Radiologic Physics", 3),
        t("RADSCI 3483", "Dosimetry Calculation", 3), t("RADSCI 3574", "Applied Radiation Oncology 2", 3),
        t("RADSCI 3672", "Radiologic Sectional Anatomy", 3),
        summer("RADSCI 4389", "Radiation Therapy Practicum 3", 6), summer("RADSCI 4478", "Radiation Therapy Physics 1", 3),
        summer("RADSCI 4485", "Treatment Planning", 2),
        t("RADSCI 4482", "Radiation Therapy Physics 2", 3), t("RADSCI 4489", "Radiation Therapy Practicum 4", 6),
        t("RADSCI 4530", "Quality Management in Radiologic Sciences", 3), t("RADSCI 4670", "Radiobiology and Radiation Protection", 2),
        t("RADSCI 4589", "Radiation Therapy Practicum 5", 8), t("RADSCI 4618", "Clinical Radiation Oncology", 2),
        t("RADSCI 4630", "Transitions to Clinical Practice", 2),
    ]),
], "137 credit hours. Year-3 summer is in session.", credits=137)

RAD_RAD = track("med-rad-radiography", "med-bs-radsci", "Radiography", "https://u.osu.edu/hrssso/radiography-gen/", [
    RAD_PHYSIO,
    req("prof", "Radiography professional curriculum (years 3-4)", [
        t("RADSCI 3089", "Radiography Practicum I", 4), t("RADSCI 3310", "Introduction to the Radiation Sciences", 2),
        t("RADSCI 3411", "Radiographic Procedures I", 3), t("RADSCI 3425", "Radiographic Imaging I", 3),
        t("RADSCI 3189", "Radiography Practicum 2", 5), t("RADSCI 3412", "Radiographic Procedures 2", 3),
        t("RADSCI 3471", "Radiologic Physics", 3), t("RADSCI 3672", "Radiologic Sectional Anatomy", 3),
        summer("RADSCI 4089", "Radiography Practicum III", 7), summer("RADSCI 4530", "Quality Management in Radiologic Sciences", 3),
        t("RADSCI 4189", "Radiography Practicum 4", 5), t("RADSCI 4615", "Radiographic Clinical Correlations", 3),
        t("RADSCI 4670", "Radiobiology and Radiation Protection", 2), t("HTHRHSC 5300", "Management Principles", 3),
        t("RADSCI 4289", "Radiography Practicum 5", 5), t("RADSCI 4326", "Administrative Aspects of the Radiologic Sciences", 2),
        t("RADSCI 4630", "Transitions to Clinical Practice", 2), t("RADSCI 5389", "Administration and Quality Management Practicum", 3),
    ]),
], "131 credit hours. Observation must be in fluoroscopy/radiography (ED and OR) only. Year-3 summer is in session.", credits=131)

RAD_SONO = track("med-rad-sonography", "med-bs-radsci", "Sonography", "https://u.osu.edu/hrssso/sonography-gen/", [
    req("physio", "Human physiology (C- or higher)", [course("EEOB 2520", grade="C-", notes="The Sonography guide lists EEOB 2520 only.")]),
    req("prof", "Sonography professional curriculum (years 3-4)", [
        t("RADSCI 3310", "Introduction to the Radiation Sciences", 2), t("RADSCI 3431", "General Concentration in Sonography 2", 3),
        t("RADSCI 3486", "Diagnostic Medical Sonography Physics 1", 3), t("RADSCI 3489", "Diagnostic Medical Sonography Practicum I", 4),
        t("RADSCI 3430", "General Concentration in Sonography 1", 3), t("RADSCI 3487", "Diagnostic Medical Sonography Physics 2", 3),
        t("RADSCI 3589", "Diagnostic Medical Sonography Practicum II", 7), t("RADSCI 3672", "Radiologic Sectional Anatomy", 3),
        summer("RADSCI 3689", "Sonography Practicum III", 7), summer("RADSCI 4432", "General Concentration in Sonography 3", 2),
        summer("RADSCI 4488", "Diagnostic Medical Sonography Physics 3", 2), summer("RADSCI 4530", "Quality Management in Radiologic Sciences", 3),
        t("RADSCI 4325", "Administrative and Quality Management in Sonography", 2), t("RADSCI 4520", "Vascular Sonography 1", 3),
        t("RADSCI 4689", "Vascular Sonography Practicum I", 7), t("RADSCI 4521", "Vascular Sonography 2", 3),
        t("RADSCI 4630", "Transitions to Clinical Practice", 2), t("RADSCI 4789", "Vascular Sonography Practicum II", 7),
    ]),
], "General and vascular sonography (ultrasound); 136 credit hours. Year-3 summer is in session.", credits=136)

RT_URL = "https://u.osu.edu/hrssso/respiratory-therapy-gen/"
RT = degree("med-bs-respiratory-therapy", "BS Respiratory Therapy", MED,
            "Respiratory Therapy (BS in Health and Rehabilitation Sciences), program guide 2026", RT_URL, 134, [
    SURVEY,
    req("rt-prereq", "Program prerequisites (C- or higher)", [
        bio_1113(grade="C-"), chem_1210(grade="C-"),
        course("ENGLISH 1110", alternates=["ENGLISH 1110.01", "ENGLISH 1110.02", "ENGLISH 1110.03"], grade="C-"),
        math1148(grade="C-"), course("HTHRHSC 2500", grade="C-"), course("PHYSICS 1200", grade="C-"),
        course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C-"),
        anatomy(grade="C-"), physiology(grade="C-"), micro(alts=("MICRBIO 4000.02",), grade="C-"),
        course("STAT 1450", alternates=["STAT 1450.01", "STAT 1450.02"], grade="C-"),
    ]),
    req("rt-professional", "Respiratory Therapy professional curriculum (years 3-4)", [
        t("RESPTHR 4320", "Components of Respiratory Health and Disease", 4), t("RESPTHR 4400", "Basic Respiratory Care", 5),
        t("RESPTHR 4410", "Introduction to Clinical Respiratory Care", 4), t("RESPTHR 4430", "Evaluation of Respiratory Function", 5),
        t("HTHRHSC 5510", "Pharmacological Aspects of Practice in HRS", 2), t("RESPTHR 4475", "Mechanical Ventilation", 5),
        t("RESPTHR 4489", "Clinical Experience Phase I", 2), t("RESPTHR 4500", "Respiratory Therapy for Special Populations", 5),
        t("RESPTHR 4515", "Intensive Respiratory Care", 3),
        summer("HTHRHSC 5300", "Management Principles and Human Resources for Health Care Professionals", 3),
        summer("RESPTHR 4589", "Clinical Experience Phase II", 8),
        t("HTHRHSC 4200", "Health Sciences Research", 3), t("HTHRHSC 5500", "Introduction to Pathophysiology", 4),
        t("RESPTHR 4593", "Individual Studies in Respiratory Therapy", 5, notes="2 hours in autumn and 3 in spring of year 4."),
        t("RESPTHR 4689", "Introduction to Advanced Clinical Practice Phase I", 2), t("RESPTHR 4895", "Seminar", 1),
        t("RESPTHR 5525", "Teaching and Learning Respiratory Therapy", 2), t("RESPTHR 5600", "Fundamentals of Respiratory Care Research", 2),
        t("RESPTHR 4789", "Introduction to Advanced Clinical Practice Phase II", 5), t("RESPTHR 5520", "Issues in Respiratory Care", 2),
    ]),
], SHRS_RULES + " Admits once a year for autumn (Autumn 2027 deadline Jan. 31, 2027); competitive applicants are interviewed. "
               "Class size 22. First-year students with a 3.5 GPA and half the prerequisites done may apply early. About 1,000 "
               "clinical hours; graduates sit for the RRT credential. Year-3 summer is in session.", reflection=HRS_REFLECT)


# ---------- College of Nursing ----------

BSN_URL = "https://nursing.osu.edu/degrees-programs/bachelor-science-nursing"
BSN_PREREQ = req("bsn-prereq", "Seven BSN prerequisites (C+ or higher; labs where noted)", [
    course("ANATOMY 2300", alternates=["ANATOMY 3300", "ANATOMY 3300.01", "ANATOMY 3300.02", "EEOB 2511", "EEOB 2510"], grade="C+",
           notes="Human anatomy with lab: ANATOMY 2300, 3300, or EEOB 2511."),
    course("EEOB 2520", alternates=["PHR 3100", "PHYSIO 3200"], equivalents=["PHYSIO 3101"], grade="C+",
           notes="Human physiology: EEOB 2520, PHR 3100, PHYSIO 3200, or PHYSIO 3101 + 3102."),
    course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C+"),
    course("SOCIOL 1101", alternates=["SOCIOL 1101H", "SOCIOL 1102", "RURLSOC 1500"], grade="C+"),
    course("CHEM 1110", alternates=["CHEM 1210", "CHEM 1220", "CHEM 1610", "CHEM 1620", "CHEM 1910H", "CHEM 1920H", "CHEM 2510",
                                    "CHEM 2520", "CHEM 2610", "CHEM 2620", "CHEM 2910H", "BIOCHEM 2210"], equivalents=["CHEM 1206"],
           grade="C+", notes="Chemistry with lab (CHEM 1206 counts only with 1208)."),
    course("BIOLOGY 1113", alternates=["BIOLOGY 1101", "BIOLOGY 1102", "BIOLOGY 1110", "BIOLOGY 1113.01", "BIOLOGY 1113.02",
                                       "BIOLOGY 1113H", "BIOLOGY 1114"], grade="C+", notes="Biology with lab."),
    course("ENGLISH 1110", alternates=["ENGLISH 1110.01", "ENGLISH 1110.02", "ENGLISH 1110.03"], grade="C+"),
], notes="Second-Year Enrollment and Direct Admission both need all seven with C+ or higher (B or higher where the school has "
         "no +/- grades) and a 3.2 cumulative GPA by the end of spring of year 1. AP scores of 3+ can count.")

BSN = degree("nur-bsn", "BS Nursing (BSN)", NUR, "Bachelor of Science in Nursing (traditional, current College of Nursing curriculum)",
             BSN_URL, 122, [
    BSN_PREREQ,
    req("bsn-support", "Required support courses", [
        course("STAT 1350", alternates=["STAT 1350.01", "STAT 1350.02", "STAT 1450", "STAT 1450.01", "STAT 1450.02", "STAT 2450"],
               grade=None, notes="STAT 1350, 1450, or 2450."),
        course("MICRBIO 4010", grade=None),
        course("HUMNNTR 2200", alternates=["HUMNNTR 2410"], grade=None,
               notes="Direct Admission students take HUMNNTR 2200; others may take 2200 or 2410."),
    ]),
    req("bsn-nursing", "Required nursing courses (lock-step, years 2-4)", [course(c, grade=None) for c in (
        "NURSING 2271", "NURSING 2451", "NURSING 2200", "NURSING 2500", "NURSING 5115", "NURSING 2272", "NURSING 2452",
        "NURSING 2201", "NURSING 2782", "NURSING 3271", "NURSING 3280", "NURSING 3460", "NURSING 3272", "NURSING 3260",
        "NURSING 3780", "NURSING 3240", "NURSING 4241", "NURSING 4341", "NURSING 4401", "NURSING 4402", "NURSING 4590",
        "NURSING 4310", "NURSING 4520")]),
    pick("bsn-elective", "Nursing elective support course", 1, [course(c, grade=None) for c in (
        "HTHRHSC 2102", "HTHRHSC 2210", "HTHRHSC 2220", "HTHRHSC 3220", "HTHRHSC 3230", "NRSADVN 3113", "NRSADVN 3114",
        "NRSADVN 3115", "NRSADVN 3116", "NRSADVN 3117", "NURSING 3200", "NURSING 3431", "NURSING 4110", "NURSING 4150",
        "NURSING 2781H", "NURSING 2890.01H")],
        notes="From the College of Nursing's elective support course list (honors seminars are for BSN Honors students admitted "
              "Autumn 2024+). Confirm how many elective hours your plan needs with your advisor."),
], "Admission to the nursing major is separate from admission to Ohio State. Pathways: Direct Admission (from high school: top 10%, "
   "ACT Math 26 / SAT Math 610, Common App by Nov. 1), Second-Year Enrollment (apply Oct. 1-Feb. 1 of year 1: 30 credit hours, "
   "3.2 GPA, seven prerequisites with C+), and Pre-Nursing (hold a 3.2 Ohio State GPA; declare by the first Friday of spring "
   "for priority). One year of prerequisites, then three lock-step years of nursing. Must be 18 by Oct. 1 of the first clinical "
   "year. Prepares for the NCLEX-RN.", gpa=2.0)

RNBSN_URL = "https://nursing.osu.edu/degrees-programs/rn-bsn"
RNBSN = degree("nur-rn-bsn", "BS Nursing: RN to BSN (online)", NUR, "RN to BSN online program (current)", RNBSN_URL, 120, [
    req("rn-core", "Core nursing courses (21 hours, online)", [course(c, grade=None) for c in (
        "NRSADVN 2440", "NRSADVN 4600", "NRSADVN 4780", "NRSADVN 4520", "NRSADVN 4240", "NRSADVN 3430", "NRSADVN 4402")]),
    hours("rn-elective", "Nursing elective (3 hours)", 3, [], pattern=r"^(NRSADVN|NURSING) [2-5]\d{3}",
          notes="One 3-credit nursing elective at Ohio State."),
    req("rn-connection", "GE Connection Seminar", [course("GENED 2601.01", "GE Connection Seminar", 1, grade=None)]),
    group("{p}-ge-citizenship", "GE Theme: Citizenship for a Diverse & Just World", "ge", ge_category="theme-citizenship",
          min_credits=4, notes="4-6 hours; university requirement for RN to BSN students."),
    civic(required=False),
    manual("rn-transfer", "Associate degree / transfer credit and remaining GE",
           "Your ADN or diploma coursework transfers in; an individualized plan covers any remaining general education. You "
           "need 120 total hours and 30 hours at Ohio State. Confirm your plan with your RN to BSN advisor."),
], "For licensed RNs (or Ohio students in their last ADN/diploma semester). Fully online, asynchronous; 3-4 semesters. Requires "
   "an ACEN/CNEA-accredited ADN or diploma, 2.0 GPA, and an unrestricted RN license by NRSADVN 4240. Spring 2027 deadline "
   "Nov. 30, 2026; summer 2027 applications open Dec. 1, 2026.", ge=False)


# ---------- College of Public Health ----------

BSPH_URL = "https://cph.osu.edu/students/undergraduate/curriculum"
BSPH = degree("cph-bsph", "BS Public Health (BSPH)", CPH,
              "Bachelor of Science in Public Health, curriculum guides effective Autumn 2026", BSPH_URL, 121, [
    req("bsph-prereq", "Major prerequisite (C or higher)", [course("PUBHLTH 2010", alternates=["PUBHLTH 2010H"], grade="C")]),
    req("bsph-coreq", "Major corequisite: biology", [course("BIOLOGY 1101", alternates=[
        "BIOLOGY 1110", "BIOLOGY 1113", "BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H", "BIOLOGY 1114"], grade="C-",
        notes="BIOLOGY 1101, 1110, 1113.0x, or 1114 (also the GE Natural Science).")]),
    req("bsph-core", "Major core (C- or higher)", [
        course("PUBHLTH 1100", alternates=["PUBHLTH 1100H"]), course("PUBHBIO 2210", alternates=["PUBHBIO 2210H"]),
        course("PUBHEHS 3310"), course("PUBHEPI 2410", alternates=["PUBHEPI 2410H"]), course("PUBHHBP 3510"),
        course("PUBHHMP 3610", alternates=["PUBHHMP 3610H"]), course("PUBHEPI 4410"), course("ENGLISH 3307"),
        t("PUBHLTH 3050", "Public Health Perspectives on Disease", 3), t("PUBHLTH 3060", "Technology, Innovation, and Public Health", 3),
        t("PUBHLTH 4060", "US and International Health Policy", 3), course("PUBHLTH 3180", alternates=["PUBHLTH 3180E"]),
    ]),
    pick("bsph-capstone", "Capstone experience (choose one)", 1, [
        course("PUBHLTH 4191"), course("PUBHLTH 4998"), course("PUBHLTH 4999"), course("PUBHLTH 4999.01H"),
        course("PUBHLTH 3189.05"), course("EARTHSC 5797.20")],
        notes="Or another CPH pre-approved education abroad experience."),
], "Direct admission from high school (Common App, public health as intended major). Ohio State students change in with a 2.5 GPA, "
   "12 graded hours and a C or better in PUBHLTH 2010 (otherwise the pre-major). 2.5 cumulative and major GPA to graduate; C- in "
   "every major course. Pick a specialization below. Combined BSPH/MPH: 3.5 GPA and 90 hours.", gpa=2.5, entry_from="autumn-2026")

PH_ELECT = lambda n: hours("electives", f"Public health electives ({n} hours)", n, [],  # noqa: E731
                           pattern=r"^PUBH(LTH|BIO|EHS|EPI|HBP|HMP) [1-5]\d{3}",
                           notes="Any additional College of Public Health courses not used for another major requirement.")
BSPH_EPH = track("cph-bsph-eph", "cph-bsph", "Environmental Public Health", "https://cph.osu.edu/doc/curriculum-guide/bsph-eph-curriculum-guide", [
    req("spec", "Specialization courses", [course(c) for c in ("EARTHSC 3411", "PUBHEHS 4530", "PUBHEHS 5315", "PUBHEHS 5335", "PUBHEHS 5340")]),
    req("support", "Specialization supporting courses", [
        math_precalc(grade=None), course("CHEM 1210", grade=None), course("CHEM 1220", grade=None), course("CHEM 2510", grade=None),
        course("CHEM 2540", grade=None), course("MICRBIO 4000.01", alternates=["MICRBIO 4000.02"], grade=None),
        course("PHYSICS 1200", grade=None)]),
    PH_ELECT(6),
], "Environmental health science track (chemistry, physics, microbiology). PUBHEHS 4530 is cross-listed with FDSCTE 4536.",
   catalog="BSPH Environmental Public Health, effective Autumn 2026")
BSPH_PHM = track("cph-bsph-phm", "cph-bsph", "Public Health Methods", "https://cph.osu.edu/doc/curriculum-guide/bsph-phm-curriculum-guide", [
    req("spec", "Specialization courses", [course("PUBHEHS 4325"), course("PUBHEPI 3411"),
                                           t("PUBHLTH 3070", "Public Health Data: Finding the Facts", 3),
                                           t("PUBHLTH 5015", "Public Health Data Analytics", 3),
                                           t("PUBHLTH 5050", "Public Health Foundations of Maternal and Child Health", 3)]),
    PH_ELECT(12),
], "Data, field investigation and maternal/child health methods (new for Autumn 2026 admits).",
   catalog="BSPH Public Health Methods, effective Autumn 2026")
BSPH_PHS = track("cph-bsph-phs", "cph-bsph", "Public Health Sociology", "https://cph.osu.edu/doc/curriculum-guide/bsph-phs-curriculum-guide", [
    req("coreq", "Specialization corequisite (also GE Social & Behavioral Sciences)", [
        course("SOCIOL 1101", alternates=["SOCIOL 1101H", "SOCIOL 1102", "RURLSOC 1500"])]),
    req("spec", "Specialization courses", [course(c) for c in ("SOCIOL 2463", "SOCIOL 3597.02", "SOCIOL 3630", "SOCIOL 4629")]),
    pick("soc-elective", "Sociology elective (one)", 1, cs("SOCIOL 3200 3302 3306 3340 3380 3460 3464 4506 4508 4509 4609 4635 "
                                                         "4791 5450 5605")),
    PH_ELECT(12),
], "Social determinants of health and health disparities.", catalog="BSPH Public Health Sociology, effective Autumn 2026")


# ---------- College of Pharmacy ----------

BSPS_URL = ("https://pharmacy.osu.edu/education/undergraduate-programs/bachelor-science-pharmaceutical-sciences-bsps/"
            "bsps-curriculum")
BSPS = degree("phr-bsps", "BS Pharmaceutical Sciences (BSPS)", PHR, "Bachelor of Science in Pharmaceutical Sciences (current curriculum)",
              BSPS_URL, 121, [
    req("bsps-science", "Core sciences and math", [
        course("CHEM 1210", grade=None), course("CHEM 1220", grade=None), course("BIOLOGY 1113", alternates=[
            "BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H"], grade=None), math_precalc(grade=None),
        course("CHEM 2510", grade=None), course("CHEM 2540", grade=None), course("CHEM 2520", grade=None),
        course("PHR 3100", alternates=["PHYSIO 3200"], grade=None, notes="PHR 3100 or PHYSIO 3200."),
        course("STAT 1450", alternates=["STAT 1450.01", "STAT 1450.02", "STAT 2450", "STAT 2480"], grade=None),
    ]),
    req("bsps-core", "BSPS required courses", [course(c, grade=None) for c in (
        "PHR 1100", "PHR 2100", "PHR 2101", "PHR 2500", "PHR 3110", "PHR 3200", "PHR 3500", "PHR 4000", "PHR 4010", "PHR 4600")]),
    hours("bsps-electives", "BSPS electives (10 hours)", 10, [], pattern=r"^PHR [2-5]\d{3}",
          notes="From the college's approved BSPS electives list (pharmacy.osu.edu, 'BSPS Choice Sciences & Electives'). BuckAI "
                "counts PHR courses; confirm others with your advisor."),
], "Direct admission: pick Pharmaceutical Sciences on your Ohio State application. Two pathways (pick one below). The PharmD "
   "needs a bachelor's degree, so most students finish BSPS + PharmD in 7-8 years; the combined BSPS/PharmD saves a year, and the "
   "Early Assurance Program guarantees a PharmD seat if you meet its requirements.")
BSPS_HCP = track("phr-bsps-hcp", "phr-bsps", "Healthcare Professions Pathway", BSPS_URL, [
    hours("choice", "BSPS choice sciences (18 hours)", 18, [], pattern=r"^(PHR|BIOCHEM|MICRBIO|MOLGEN|ANATOMY|PHYSIO|BIOPHRM|EEOB|CHEM) [2-5]\d{3}",
          notes="18 hours from the approved choice-sciences list (HCP program sheet). Confirm each course with your advisor."),
], "For students heading to pharmacy, medicine, dentistry, veterinary medicine and other clinical programs.")
BSPS_DDD = track("phr-bsps-ddd", "phr-bsps", "Drug Discovery and Development Pathway", BSPS_URL, [
    req("ddd", "Pathway courses", [course("PHR 2530", grade=None), t("PHR 4610", "Experimental Techniques in Drug Discovery", 4, grade=None)]),
    hours("choice", "BSPS choice sciences (14 hours)", 14, [], pattern=r"^(PHR|BIOCHEM|MICRBIO|MOLGEN|ANATOMY|PHYSIO|BIOPHRM|EEOB|CHEM) [2-5]\d{3}",
          notes="14 hours from the approved choice-sciences list (DDD program sheet). Confirm each course with your advisor."),
], "For graduate school and research careers in the pharmaceutical sciences.")


# ---------- College of Dentistry: Dental Hygiene ----------

DH_URL = "https://dentistry.osu.edu/academics/programs/dental-hygiene-programs/entry-level-program"
BSDH = degree("den-bsdh", "BS Dental Hygiene", DEN, "Dental Hygiene entry-level program, BS in Dental Hygiene (current)", DH_URL, 120, [
    req("dh-prereq-autumn", "Prerequisites due by the end of autumn of year 2 (C- or higher)", [
        anatomy(grade="C-"),
        course("BIOLOGY 1110", alternates=["BIOLOGY 1101", "BIOLOGY 1113", "BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H"], grade="C-"),
        course("CHEM 1110", alternates=["CHEM 1210"], equivalents=["CHEM 1206"], grade="C-", notes="CHEM 1110, 1206 + 1208, or 1210."),
        course("ENGLISH 1110", alternates=["ENGLISH 1110.01", "ENGLISH 1110.02", "ENGLISH 1110.03"], grade="C-"),
        math1148(grade="C-"), course("PSYCH 1100", alternates=["PSYCH 1100H"], grade="C-"),
    ], notes="Natural science prerequisites must be within the last ten years."),
    req("dh-prereq-spring", "Prerequisites due by the end of spring before the program (C- or higher)", [
        physiology(grade="C-"),
        course("HUMNNTR 2410", alternates=["HUMNNTR 2210", "HUMNNTR 2310"], grade="C-"),
        course("MICRBIO 4000.01", alternates=["MICRBIO 4000.02"], grade="C-"),
        course("SOCIOL 1101", alternates=["SOCIOL 1101H", "SOCIOL 1102", "RURLSOC 1500"], grade="C-"),
    ]),
    manual("dh-observation", "20 hours observing dental hygienists",
           "At least 20 documented hours with two or more hygienists in two or more practices (one a general practice), not with "
           "family, a teaching clinic, or your own employer. Logged in the application."),
    manual("dh-professional", "Professional dental hygiene curriculum (years 3-4)",
           "Two years of DENTHYG courses and clinics set by the Division of Dental Hygiene once you're admitted (e.g. DENTHYG 2110 "
           "Oral Anatomy, 2300/2310 clinical courses, 3330 and 4340 clinic). The college doesn't publish the full sequence online; "
           "confirm it with your Dental Hygiene advisor."),
], "2 + 2 program: GE and prerequisites in years 1-2, then two professional years. Apply in autumn of year 2 (window Dec. 1, 2026 "
   "- Feb. 9, 2027; interviews April, offers May). Minimum 2.7 cumulative and 2.5 science GPA (admitted average 3.5 / 3.3). To "
   "declare the pre-major: 2.7 Ohio State GPA and 12 graded hours. Prepares for licensure as a Registered Dental Hygienist.")


# ---------- Special programs ----------

SPECIAL = [
    {"id": "sp-nur-bsn-honors", "kind": "special", "name": "BSN Honors Program", "parent_id": "nur-bsn", "catalog": "BSN Honors (admitted Autumn 2024+)",
     "source_url": BSN_URL,
     "notes": "Apply at the end of year 1 once admitted to the nursing major. Research project and thesis with a faculty mentor; "
              "graduate with Honors Research Distinction in Nursing. Early registration.",
     "groups": [pick("bsnh-seminars", "Honors seminars and research methods", 3, [course(c, grade=None) for c in (
         "NURSING 2781H", "NURSING 2890.01H", "NURSING 2890.02H", "NURSING 3890.01H", "NURSING 3890.02H", "NURSING 4890.01H",
         "NURSING 4890.02H")], notes="Follow the Honors Curriculum and Course Progression sheet; confirm the full sequence with "
                                     "the BSN Honors coordinator.")]},
    {"id": "sp-cph-bsph-mph", "kind": "special", "name": "Combined BSPH/MPH (3+2)", "parent_id": "cph-bsph", "min_gpa": 3.5,
     "catalog": "Combined BSPH/MPH (current)", "source_url": "https://cph.osu.edu/combined-bsph-mph",
     "notes": "Five-year bachelor's + master's. Meet a CPH advisor a year before applying (no later than autumn of year 3); need "
              "90 hours and a 3.5 GPA; apply through the graduate (SOPHAS) process. Options: PHS/MPH-Epidemiology, PHS/MPH-HBHP, "
              "EPH/MPH-Epidemiology, EPH/MPH-Environmental Health Sciences. Nine credit hours count toward both degrees.",
     "groups": [manual("bsphmph-grad", "Graduate courses counted toward both degrees",
                       "Nine graduate credit hours from your combined-program curriculum guide, taken in year 4 after admission.")]},
    {"id": "sp-phr-eap", "kind": "special", "name": "PharmD Early Assurance Program", "parent_id": "phr-bsps",
     "min_gpa": 3.0, "catalog": "Early Assurance Program (current policy)",
     "source_url": "https://pharmacy.osu.edu/education/undergraduate-programs/bachelor-science-pharmaceutical-sciences-bsps/early-assurance",
     "notes": "For incoming first-year BSPS students; guarantees a PharmD seat if you finish the PharmD prerequisites with C- or "
              "higher, keep a 3.0 cumulative GPA, pass a final interview, take PHR 2510/2511H, and submit PharmCAS. Declare "
              "matriculation plans by Oct. 1 of the year before.",
     "groups": [
         req("eap-intro", "Introduction to Pharmacy", [course("PHR 2510", alternates=["PHR 2511H"], grade="C-")]),
         req("eap-prereq", "PharmD prerequisites (C- or higher)", [
             course("BIOLOGY 1113", alternates=["BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H"], grade="C-"),
             course("CHEM 1210", grade="C-"), course("CHEM 1220", grade="C-"), course("CHEM 2510", grade="C-"),
             course("CHEM 2540", grade="C-"), course("CHEM 2520", grade="C-"), math_precalc(grade="C-"),
             course("STAT 1450", alternates=["STAT 1450.01", "STAT 1450.02", "STAT 1350"], grade="C-"),
             course("MICRBIO 4000.01", alternates=["MICRBIO 4000.02"], grade="C-"),
             course("PHR 3200", alternates=["BIOCHEM 4511", "BIOCHEM 5613"], grade="C-"),
             course("PHR 3100", alternates=["EEOB 2520", "PHYSIO 3200"], equivalents=["PHYSIO 3101"], grade="C-"),
         ]),
     ]},
    {"id": "sp-phr-bsps-pharmd", "kind": "special", "name": "Combined BSPS/PharmD", "parent_id": "phr-bsps",
     "catalog": "Combined BSPS/PharmD (current)", "source_url": BSPS_URL,
     "notes": "Finish the BSPS and PharmD one year sooner: the first PharmD year completes the bachelor's. See the Combined Degree "
              "Program Sheet and the PharmD admission requirements.",
     "groups": [manual("combined", "PharmD admission and first professional year",
                       "Admission to the PharmD (2.7+ GPA, prerequisites with C- or higher, interview); P1 courses finish the BSPS.")]},
]


# ---------- Minors ----------
# Sources: each minor's official advising sheet, linked from https://artsandsciences.osu.edu/academics/programs/minors
# (the minors marked (MED), (PHR), (PBHLTH), (PUB HEALTH); read November 2026). Public Health and the Arts is already in the
# Arts and Sciences minors (minor-asc-public-health-and-arts). Every health minor: C- or better in each course, 2.00 minor GPA,
# no Pass/Non-Pass, at most 6 transfer/exam hours, up to two GE overlaps, 12 hours distinct from the major and other minors.

ASC_MINORS = "https://artsandsciences.osu.edu/academics/programs/minors/"
MINOR_RULES = ("C- or better in each course and a 2.00 GPA across the minor; no Pass/Non-Pass; up to 6 hours of transfer or exam "
               "credit; up to two courses may also count for the GE; at least 12 hours distinct from your major and other minors. "
               "Declare it with your academic advisor before applying to graduate.")


def minor(slug, name, college, credits, sheet, groups, notes, excluded=()):
    return {"id": f"minor-health-{slug}", "kind": "minor", "name": f"{name} Minor", "college": college, "min_total_credits": credits,
            "min_gpa": 2.0, "source_url": ASC_MINORS + sheet, "catalog": f"{name} minor advising sheet (current)",
            "excluded_programs": list(excluded), "notes": f"{credits} credit hours. {notes} {MINOR_RULES}",
            "groups": [dict(g, id=f"mh-{slug}-{g['id']}") for g in groups]}


MINORS_BY_COLLEGE = {
    MED: [
        minor("aging", "Aging", MED, 12, "aging-med", [
            pick("required", "Health after mid-life or critical phases (one)", 1, "HTHRHSC 4600 3500"),
            pick("core", "Core courses (two)", 2, "HDFS 2400 5430; HTHRHSC 4700; PSYCH 3340 4552; SOCWORK 5009"),
            hours("total", "Minor total (12 hours, incl. one more listed course)", 12,
                  "HTHRHSC 4600 3500; HDFS 2400 5430; HTHRHSC 4700; PSYCH 3340 4552; SOCWORK 5009; ESWDE 5672; HTHRHSC 5610 5620 "
                  "5650 5660; HUMNNTR 3506; NRSADVN 3111; PSYCH 4597.01; SOCWORK 5011; SPHHRNG 3350",
                  notes="The courses above plus at least one additional course from the sheet. The minor coordinator approves "
                        "the Minor Program Form."),
        ], "School of Health and Rehabilitation Sciences (contact: Jessica Krok, 306 Atwell Hall)."),
        minor("bioethics", "Bioethics", MED, 15, "bioethics-med", [
            pick("bioethc", "Bioethics courses (three, min. 9 hours)", 3, "BIOETHC 2000 2010 3000 3880 4000 5030 5040 5050 5060"),
            hours("total", "Minor total (15 hours, incl. 6 hours of electives)", 15,
                  "BIOETHC 2000 2010 3000 3880 4000 5030 5040 5050 5060; ANTHROP 5600 5602; CLAS 2204; COMM 4736 4737 4738; "
                  "COMPSTD 2340 4645; ENGLISH 3361 4410; HISTORY 2066 2703 3701; HTHRHSC 2530 4000 5610; PHILOS 2342 2650 3300 "
                  "3341/3341H 5300; PHR 3430 3500 3530; PUBHLTH 2010/2010H; PUBHHBP 3510; SOCIOL 2290 3630 5450",
                  notes="Three BIOETHC courses plus electives from the sheet's list to reach 15 hours."),
        ], "Department of Biomedical Education and Anatomy (bioethics@osumc.edu)."),
        minor("health-and-wellness", "Health and Wellness", MED, 13, "health-and-wellness-med", [
            req("required", "Required courses", [course(c, alternates=[c.replace("HTHRHSC", "HW")])
                                                  for c in ("HTHRHSC 2210", "HTHRHSC 2220", "HTHRHSC 3220", "HTHRHSC 3230")]),
        ], "Four required courses (HTHRHSC or HW listings). Completing it qualifies you to sit for the National Board Certified "
           "Health and Wellness Coaching exam. School of Health and Rehabilitation Sciences advising, 206 Atwell Hall."),
        minor("human-anatomy", "Human Anatomy", MED, 14, "human-anatomy-med", [
            pick("intro", "Human anatomy (one)", 1, "ANATOMY 2300 3300"),
            hours("dissection", "Dissection: ANATOMY 4300, or ANATOMY 4350 + 5300", 4, "ANATOMY 4300 4350 5300",
                  notes="ANATOMY 4300 (4), or ANATOMY 4350 (2) + 5300 (2). 5300 needs a reviewed application."),
            hours("total", "Minor total (14 hours, incl. 5-6 hours of electives)", 14,
                  "ANATOMY 2300 3300 4300 4350 5300 3050 4200 4400 4600 4700 4900 5440 5999; NEUROSC 3050",
                  notes="At most 2 hours of ANATOMY 5440 and 2 of ANATOMY 5999 count."),
        ], "Department of Biomedical Education and Anatomy (anatomy@osumc.edu)."),
        minor("integrative-health", "Integrative Approaches to Health and Wellness", MED, 12,
              "integrative-approaches-health-and-wellness-med", [
            req("core", "Required core", "HTHRHSC 2530 4570"),
            pick("electives", "Two electives from two different NIH domains (one at 3000+)", 2,
                 "ANTHROP 3302 5602; COMPSTD 3645; DANCE 5175 2178 5191; ENGLISH 3361; PHILOS 2120 3650; SOCIOL 2290 5450; "
                 "ESPHE 2241 3200H 4245; NURSING 2460 2367; PSYCH 2301 3310 3313 4531 2303 2462; EEOB 4240; PHR 3400; "
                 "ANATOMY 3300; COMM 3620",
                 notes="Domains: alternative health systems, mind-body interventions, biologically based therapies, movement and "
                       "body-based methods, energy therapies (see the sheet). SHRS majors should plan it 4 semesters ahead."),
        ], "School of Health and Rehabilitation Sciences advising, 206 Atwell Hall. The sheet lists the core as HRS 2530/4570 "
           "(now HTHRHSC)."),
        minor("medical-laboratory-science", "Medical Laboratory Science", MED, 12, "medical-laboratory-science-med", [
            req("prereq", "Prerequisites (don't count in the minor)", [
                course("BIOLOGY 1113", alternates=["BIOLOGY 1113.01", "BIOLOGY 1113.02", "BIOLOGY 1113H"], grade=None),
                chem_1210(grade=None), course("CHEM 1220", grade=None)]),
            hours("courses", "MEDLBS courses (3-5, min. 12 hours)", 12, [
                course(a, alternates=[b]) for a, b in (("MEDLBS 5000", "MEDLBS 4000"), ("MEDLBS 5050", "MEDLBS 4050"),
                                                       ("MEDLBS 5100", "MEDLBS 4100"), ("MEDLBS 5150", "MEDLBS 4150"),
                                                       ("MEDLBS 5200", "MEDLBS 4200"), ("MEDLBS 5250", "MEDLBS 4250"),
                                                       ("MEDLBS 5300", "MEDLBS 4300"))] + [course("MEDLBS 4500")],
                  notes="4000-level versions are online, 5000-level in person; take one version of each."),
        ], "Medical Laboratory Science Division (Dr. Tammy Bannerman, 535 Atwell Hall). Popular with pre-med, pre-dental, "
           "pre-pharmacy and pre-PA students.", excluded=["med-bs-mls"]),
        minor("medical-pharmacology", "Medical Pharmacology", MED, 15, "medical-pharmacology-med", [
            req("courses", "Required courses (online; start with BIOPHRM 5600)", "BIOPHRM 5600 5050 5300 5400 5500 5824"),
        ], "Online minor from the Department of Biological Chemistry and Pharmacology; good preparation for medical, dental, "
           "veterinary, optometry and nursing school."),
    ],
    CPH: [
        minor("epidemiology", "Epidemiology", CPH, 15, "epidemiology-pbhlth", [
            req("core", "Required core", [course("PUBHBIO 2210", alternates=["PUBHBIO 2210H"]), course("PUBHEPI 2410", alternates=["PUBHEPI 2410H"])]),
            pick("infectious", "Infectious disease epidemiology (one)", 1, "PUBHEPI 3411 5412"),
            pick("chronic", "Chronic disease epidemiology (one)", 1, "PUBHEPI 5438 4410"),
            pick("elective", "Three epidemiology courses in all (infectious + chronic + one more)", 3, "PUBHEPI 3411 5412 5438 4410 4432",
                 notes="Any unused infectious or chronic disease course above, or PUBHEPI 4432 Injury: A Public Health Problem "
                       "(this group counts all three of your PUBHEPI choices together)."),
        ], "College of Public Health (cph@cph.osu.edu, 100 Cunz Hall).", excluded=["cph-bsph"]),
        minor("global-public-health", "Global Public Health", CPH, 15, "global-public-health-pub-health", [
            req("courses", "Required courses", [course("PUBHLTH 2010", alternates=["PUBHLTH 2010H"]),
                                                course("PUBHEPI 2410", alternates=["PUBHEPI 2410H"]), course("PUBHEHS 3310"),
                                                course("PUBHHBP 3510"), course("PUBHHMP 3610", alternates=["PUBHHMP 3610H"])]),
        ], "College of Public Health (cph@cph.osu.edu, 100 Cunz Hall).", excluded=["cph-bsph"]),
    ],
    PHR: [
        minor("pharmaceutical-sciences", "Pharmaceutical Sciences", PHR, 12, "pharmaceutical-sciences-phr", [
            req("required", "Required course", "PHR 2500"),
            hours("electives", "Electives (9 hours; one contemporary-issues course; 6 hours at 3000+)", 9,
                  "PHR 2010 2100 2101 2367.01 2400.01 2410 2420 2510/2511H 2520 2530 3400 3420 3430 3440 3500 3520 3530 3540 3550 "
                  "3708 3710 4000 4010 4193 4210H 4330 4390 4402 4420 4430 4440 4600 4610 4998 5010 5410 5540 5550 5560 5590",
                  notes="Contemporary-issues courses are starred on the sheet (e.g. PHR 2010, 2400.01, 2410, 3420, 3440, 3500). "
                        "HISTORY 3708 is cross-listed with PHR 3708."),
        ], "College of Pharmacy undergraduate advising, 150 Parks Hall (COP-BSPSInfo@osu.edu).", excluded=["phr-bsps"]),
    ],
}


# ---------- Build: degrees and tracks by college ----------

BY_COLLEGE = {
    MED: [HS, HIMS, MLS, MLS_CERT, MLS_SCI, RAD, RAD_ECHO, RAD_RT, RAD_RAD, RAD_SONO, RT],
    NUR: [BSN, RNBSN, SPECIAL[0]],
    CPH: [BSPH, BSPH_EPH, BSPH_PHM, BSPH_PHS, SPECIAL[1]],
    PHR: [BSPS, BSPS_HCP, BSPS_DDD, SPECIAL[2], SPECIAL[3]],
    DEN: [BSDH],
}


# ---------- Admissions: undergraduate majors and graduate/professional programs ----------
# Each requirement: (category, requirement, osu_courses, min_grade, notes). osu_courses: any one satisfies it; "A+B" = both.
# category: course | gpa | test | experience | application | other

def R(cat, text, courses="", grade=None, notes=None, required=True, timing=None):
    codes = [c.strip() for c in re.split(r"\s*;\s*", courses) if c.strip()] if courses else []
    return {"category": cat, "requirement": text, "osu_courses": codes, "min_grade": grade, "notes": notes, "required": required,
            "timing": timing}


ANAT = "ANATOMY 2300; ANATOMY 3300.01; ANATOMY 3300.02; EEOB 2510; EEOB 2511"
PHYS_ = "EEOB 2520; PHYSIO 3200"
BIO1113 = "BIOLOGY 1113; BIOLOGY 1113.01; BIOLOGY 1113.02; BIOLOGY 1113H; BIOLOGY 1111+BIOLOGY 1112"
CHEM1 = "CHEM 1210; CHEM 1610; CHEM 1910H; CHEM 1206+CHEM 1208"
M1148 = "MATH 1148; MATH 1149; MATH 1150; MATH 1151; MATH 1152; MATH 1156; MATH 1161; MATH 1172; MATH 1181H"
MICRO = "MICRBIO 4000.01; MICRBIO 4000.02; MICRBIO 4100"

ADMISSIONS = [
    # --- Undergraduate majors with a separate admission step ---
    {"id": "adm-nur-bsn", "name": "Bachelor of Science in Nursing (BSN)", "college": NUR, "level": "undergraduate", "credential": "BSN",
     "program_id": "nur-bsn", "aliases": ["bsn", "nursing", "nurse", "pre-nursing", "prenursing", "nursing major"],
     "admission_type": "Competitive. Direct Admission from high school, or Second-Year Enrollment after one year of prerequisites "
                       "(Pre-Nursing students declared by the first Friday of spring get priority).",
     "min_gpa": 3.2, "prerequisite_grade": "C+",
     "deadlines": "Second-Year Enrollment for Autumn 2027: opens Oct. 1, 2026, deadline Feb. 1, 2027; prerequisite transcripts by "
                  "May 18, 2027 (AP scores by July 31). Direct Admission: Common App early action Nov. 1, 2026; decisions end of February.",
     "application": "Second-Year Enrollment: BSN application through Graduate and Professional Admissions. Direct Admission: select "
                    "'Nursing (Pre)' on the Common App by early action.",
     "program_length": "4 years: 1 year of prerequisites + 3 lock-step nursing years (122 credit hours).",
     "notes": "Pre-Nursing (not a guarantee): new students need ACT 25 / SAT 1200 and top 10% of their class; current students need "
              "12 hours and a 3.2 Ohio State GPA, and must keep 3.2 to stay in Pre-Nursing. Nursing courses from other schools "
              "aren't accepted. Grades of B or higher count where a school has no +/- grades.",
     "source_url": "https://nursing.osu.edu/degrees-programs/second-year-enrollment",
     "requirements": [
         R("gpa", "3.2 cumulative college GPA (all graded college work, including credit earned in high school)"),
         R("other", "30 college credit hours by the transcript deadline (transfer, CCP and AP credit count)"),
         R("other", "18 years old by Oct. 1 of the first BSN (clinical) year"),
         R("course", "Human Anatomy (with lab)", "ANATOMY 2300; ANATOMY 3300; ANATOMY 3300.01; ANATOMY 3300.02; EEOB 2511", "C+",
           "EEOB 2510 is no longer offered."),
         R("course", "Human Physiology", "EEOB 2520; PHR 3100; PHYSIO 3200; PHYSIO 3101+PHYSIO 3102", "C+"),
         R("course", "Psychology", "PSYCH 1100; PSYCH 1100H", "C+"),
         R("course", "Sociology", "SOCIOL 1101; SOCIOL 1101H; SOCIOL 1102; RURLSOC 1500", "C+"),
         R("course", "Chemistry (with lab)", "CHEM 1110; CHEM 1210; CHEM 1220; CHEM 1610; CHEM 1620; CHEM 1910H; CHEM 1920H; "
           "CHEM 2510; CHEM 2520; CHEM 2610; CHEM 2620; CHEM 2910H; BIOCHEM 2210; CHEM 1206+CHEM 1208", "C+"),
         R("course", "Biology (with lab)", "BIOLOGY 1101; BIOLOGY 1102; BIOLOGY 1110; BIOLOGY 1113; BIOLOGY 1113.01; "
           "BIOLOGY 1113.02; BIOLOGY 1113H; BIOLOGY 1114", "C+"),
         R("course", "English composition", "ENGLISH 1110; ENGLISH 1110.01; ENGLISH 1110.02; ENGLISH 1110.03", "C+"),
         R("other", "Direct Admission eligibility (from high school)", notes="Top 10% of class, ACT Math 26+ (SAT Math 610+), admitted "
           "to the Columbus campus as pre-nursing, Common App by early action; then 30 hours, 3.2 GPA and all seven prerequisites "
           "with C+ by the end of year-1 spring.", required=False),
     ]},
    {"id": "adm-nur-rn-bsn", "name": "RN to BSN (online)", "college": NUR, "level": "undergraduate", "credential": "BSN",
     "program_id": "nur-rn-bsn", "aliases": ["rn to bsn", "rn-bsn", "rn-to-bsn", "registered nurse"],
     "admission_type": "Application for licensed RNs (or Ohio ADN/diploma students in their last semester).", "min_gpa": 2.0,
     "deadlines": "Spring 2027: Nov. 30, 2026. Summer 2027 applications open Dec. 1, 2026.",
     "application": "Online application through Graduate and Professional Admissions.", "program_length": "3-4 semesters online",
     "notes": "Up to 4 RN-to-BSN credit hours transfer from another program. 21 hours of core nursing + a 3-hour nursing elective at "
              "Ohio State; 120 total and 30 at Ohio State.", "source_url": RNBSN_URL,
     "requirements": [
         R("other", "Associate degree or diploma in nursing from an ACEN- or CNEA-accredited program (conferred by the start)"),
         R("gpa", "2.0 cumulative undergraduate GPA (and 2.0 Ohio State GPA for current/former Ohio State students)"),
         R("other", "Active, unrestricted RN license by the start of NRSADVN 4240"),
     ]},
    {"id": "adm-nur-lpn-bsn", "name": "LPN to BSN", "college": NUR, "level": "undergraduate", "credential": "BSN",
     "program_id": "nur-bsn", "aliases": ["lpn to bsn", "lpn-bsn", "lpn"],
     "admission_type": "Application for Ohio LPNs.", "min_gpa": 2.5, "prerequisite_grade": "C",
     "deadlines": "Summer 2027: Jan. 10, 2027.", "program_length": "2 years full-time including summers (122 credit hours; 20 hours "
     "awarded for LPN education after NURSING 2000 and 2450)", "source_url": "https://nursing.osu.edu/degrees-programs/lpn-bsn",
     "requirements": [
         R("gpa", "LPN program GPA 2.5, or recent college work 2.75+"),
         R("other", "Unencumbered Ohio LPN license; 18 by the first clinical course"),
         R("course", "Human Anatomy (with lab)", "ANATOMY 2300; ANATOMY 3300; EEOB 2510; EEOB 2511", "C"),
         R("course", "Human Physiology", "EEOB 2520; PHR 3100; PHYSIO 3200; PHYSIO 3101+PHYSIO 3102", "C"),
         R("course", "Chemistry (with lab)", "CHEM 1110; CHEM 1210; CHEM 1220; CHEM 1610; CHEM 1620; CHEM 2510; BIOCHEM 2210", "C"),
         R("course", "English composition", "ENGLISH 1110; ENGLISH 1110.01; ENGLISH 1110.02", "C"),
         R("course", "Microbiology", "MICRBIO 4000.01; MICRBIO 4000.02", "C"),
         R("course", "Psychology", "PSYCH 1100", "C"),
         R("course", "Sociology", "RURLSOC 1500; SOCIOL 1101", "C"),
     ]},
    {"id": "adm-nur-absn", "name": "Accelerated BSN (for bachelor's degree holders)", "college": NUR, "level": "undergraduate",
     "credential": "BSN (second degree)", "program_id": None, "aliases": ["accelerated bsn", "absn", "second degree nursing"],
     "admission_type": "Competitive; non-nursing bachelor's degree required.", "min_gpa": 3.0, "prerequisite_grade": "B-",
     "deadlines": "Summer 2027: Jan. 10, 2027 (prerequisites done by the deadline).", "program_length": "5 consecutive semesters, 59 credit hours",
     "source_url": "https://nursing.osu.edu/degrees-programs/accelerated-bachelor-science-nursing",
     "requirements": [
         R("other", "Non-nursing bachelor's degree conferred by the first of the month the program starts"),
         R("gpa", "3.0 cumulative GPA on all college work"),
         R("course", "Human Anatomy (lab, all body systems)", "ANATOMY 2300; ANATOMY 3300; EEOB 2510; EEOB 2511", "B-"),
         R("course", "Human Physiology (all body systems)", "EEOB 2520; PHR 3100; PHYSIO 3200; PHYSIO 3101+PHYSIO 3102", "B-"),
         R("course", "Human Nutrition (lifespan)", "HUMNNTR 2210; HUMNNTR 2310; HUMNNTR 2410", "B-"),
         R("course", "Microbiology (lab)", "MICRBIO 4000.01; MICRBIO 4000.02", "B-"),
         R("course", "Psychology", "PSYCH 1100", "B-"),
         R("course", "Chemistry (lab, 4 hours)", "CHEM 1110; CHEM 1210; CHEM 1220; CHEM 1610; CHEM 1620; CHEM 2510; BIOCHEM 2210", "B-"),
     ]},
    {"id": "adm-med-health-sciences", "name": "Health Sciences (BS in Health and Rehabilitation Sciences)", "college": MED,
     "level": "undergraduate", "credential": "BS", "program_id": "med-bs-health-sciences",
     "aliases": ["health sciences", "health science major", "hrs", "health and rehabilitation sciences", "pre-pa", "pre pa"],
     "admission_type": "Secondary admission to the professional program (usually autumn of year 3). Honors/Scholars students with a "
                       "3.0 GPA in years 1-2 can be admitted directly.",
     "min_gpa": 2.5, "prerequisite_grade": "C-",
     "deadlines": "Spring 2027: Oct. 1, 2026. Summer 2027: Feb. 1, 2027 (prerequisites done by end of Autumn 2026). Autumn 2027: "
                  "preferred Jan. 31, 2027, final May 1, 2027. International one month earlier.",
     "application": "Graduate and Professional Admissions online application (gpadmissions.osu.edu).",
     "program_length": "2 professional years (120 credit hours total)", "source_url": HS_URL,
     "requirements": [
         R("gpa", "2.50 cumulative GPA on all college work"),
         R("course", "Human anatomy", ANAT, "C-"), R("course", "Human physiology", PHYS_, "C-"),
         R("course", "Math: MATH 1148 or higher", M1148, "C-"),
         R("course", "Three sciences, one with a lab", "BIOLOGY 1101; BIOLOGY 1102; BIOLOGY 1110; BIOLOGY 1111+BIOLOGY 1112; "
           "BIOLOGY 1113; BIOLOGY 1114; CHEM 1110; CHEM 1206+CHEM 1208; CHEM 1210; CHEM 1220; PHYSICS 1200; PHYSICS 1201; "
           "HUMNNTR 2410; MICRBIO 4000.01; MICRBIO 4100", "C-", "Count three of these."),
         R("course", "Medical terminology (corequisite, before graduation)", "HTHRHSC 2500; CLAS 2010", "C-", required=False),
         R("course", "Psychology (corequisite)", "PSYCH 1100", "C-", required=False),
         R("course", "Statistics (corequisite)", "STAT 1350.01; STAT 1350.02; STAT 1450; STAT 2450", "C-", required=False),
         R("course", "Sociology (corequisite)", "SOCIOL 1101; SOCIOL 1102; RURLSOC 1500", "C-", required=False),
     ]},
    {"id": "adm-med-hims", "name": "Health Information Management and Systems", "college": MED, "level": "undergraduate",
     "credential": "BS", "program_id": "med-bs-hims", "aliases": ["hims", "health information management", "health informatics"],
     "admission_type": "Secondary admission, autumn only; competitive applicants interviewed.", "min_gpa": 2.5, "prerequisite_grade": "C-",
     "deadlines": "Autumn 2027: Jan. 31, 2027.", "program_length": "2 professional years (123 credit hours)", "source_url": HIMS_URL,
     "requirements": [
         R("gpa", "2.50 cumulative GPA"),
         R("course", "Biology", "BIOLOGY 1101; " + BIO1113, "C-"), R("course", "English composition", "ENGLISH 1110.01; ENGLISH 1110.02", "C-"),
         R("course", "Math: MATH 1148 or higher", M1148, "C-"), R("course", "Psychology", "PSYCH 1100", "C-"),
         R("course", "Accounting", "ACCTMIS 2000; ACCTMIS 2200", "C-"), R("course", "Human anatomy", ANAT, "C-"),
         R("course", "Communication", "COMM 2131; COMM 2110", "C-"), R("course", "Economics", "ECON 2001.01; ECON 2001.02; ECON 2001.03", "C-"),
         R("course", "Microcomputer Applications in the Health Sciences", "HIMS 5648", "C-"), R("course", "Human physiology", PHYS_, "C-"),
         R("course", "Medical terminology", "HTHRHSC 2500", "C-"), R("course", "Statistics", "STAT 1450.01; STAT 1450.02", "C-"),
         R("course", "One prerequisite elective", "ENGLISH 3304; ENGLISH 3305; PUBHEPI 2410; MICRBIO 4000.01; MICRBIO 4010; BIOLOGY 1114", "C-"),
         R("experience", "Shadowing an HIM professional", notes="Encouraged, not required.", required=False),
     ]},
    {"id": "adm-med-mls", "name": "Medical Laboratory Science", "college": MED, "level": "undergraduate", "credential": "BS",
     "program_id": "med-bs-mls", "aliases": ["medical laboratory science", "mls", "med lab", "medical technology", "clinical lab"],
     "admission_type": "Secondary admission. Certification track: 32 seats, autumn only. Medical Science track: any term (autumn "
                       "recommended), no enrollment cap.", "min_gpa": 2.5, "prerequisite_grade": "C-",
     "deadlines": "Certification track, Autumn 2027: Jan. 31, 2027 (program guide). Medical Science track: rolling.",
     "notes": "Admission weighs cumulative and science GPA (math, chemistry, biology), a personal statement and prerequisites completed.",
     "program_length": "2 professional years (120 credit hours)", "source_url": "https://hrs.osu.edu/academics/undergraduate-programs/medical-laboratory-science/admissions-details",
     "requirements": [
         R("gpa", "2.50 cumulative GPA"), R("course", "Biology", BIO1113, "C-"), R("course", "General Chemistry I", CHEM1, "C-"),
         R("course", "General Chemistry II", "CHEM 1220; CHEM 1620", "C-"), R("course", "Math: MATH 1148 or higher", M1148, "C-"),
         R("course", "Medical terminology", "HTHRHSC 2500", "C-"), R("course", "Microbiology", MICRO, "C-"),
         R("course", "Organic chemistry/biochemistry sequence", "CHEM 2510+BIOCHEM 4511; BIOPHRM 3311+BIOPHRM 3312", "C-",
           "Both courses must be done by autumn of the program's second year."),
         R("course", "Statistics", "STAT 1350.01; STAT 1450; STAT 2450", "C-"),
     ]},
    {"id": "adm-med-radsci", "name": "Radiologic Sciences and Therapy", "college": MED, "level": "undergraduate", "credential": "BS",
     "program_id": "med-bs-radsci", "aliases": ["radiologic", "radiology", "radiography", "sonography", "ultrasound",
                                                 "echocardiography", "radiation therapy", "x-ray"],
     "admission_type": "Secondary admission, autumn only; Echocardiography, Radiation Therapy, Radiography, Sonography tracks.",
     "min_gpa": 2.5, "min_science_gpa": 2.5, "prerequisite_grade": "C-",
     "deadlines": "Jan. 31 (application and observation form).",
     "experience": "8 documented hours of patient-contact observation in each modality you apply to; CPR before the program.",
     "program_length": "2 professional years (131-137 credit hours)", "source_url": "https://hrs.osu.edu/academics/undergraduate-programs/radiologic-science-and-therapy/admissions-details",
     "requirements": [
         R("gpa", "2.5 science GPA (and 2.50 cumulative); 36+ semester hours by the end of spring"),
         R("experience", "8 hours of observation in the modality (on the program's form)"),
         R("course", "Human anatomy", ANAT, "C-"), R("course", "Biology", BIO1113, "C-"),
         R("course", "Chemistry", "CHEM 1110; CHEM 1210; CHEM 1206+CHEM 1208", "C-"),
         R("course", "English composition", "ENGLISH 1110.01; ENGLISH 1110.02", "C-"),
         R("course", "Human physiology", PHYS_, "C-", "Sonography: EEOB 2520."),
         R("course", "Math", "MATH 1150; MATH 1148+MATH 1149", "C-"), R("course", "Medical terminology", "HTHRHSC 2500", "C-"),
         R("course", "Introduction to Pathophysiology", "HTHRHSC 5500", "C-"), R("course", "Physics I", "PHYSICS 1200", "C-"),
         R("course", "Physics II", "PHYSICS 1201", "C-"), R("course", "Psychology", "PSYCH 1100", "C-"),
         R("course", "U.S. health care system", "HTHRHSC 5370; PUBHHMP 3610", "C-"),
     ]},
    {"id": "adm-med-rt", "name": "Respiratory Therapy", "college": MED, "level": "undergraduate", "credential": "BS",
     "program_id": "med-bs-respiratory-therapy", "aliases": ["respiratory therapy", "respiratory therapist", "rrt"],
     "admission_type": "Secondary admission, autumn only; class of 22; competitive applicants interviewed.", "min_gpa": 2.5,
     "prerequisite_grade": "C-", "deadlines": "Autumn 2027: Jan. 31, 2027.", "program_length": "2 professional years incl. summer (134 credit hours)",
     "source_url": RT_URL,
     "requirements": [
         R("gpa", "2.50 cumulative GPA"), R("course", "Biology", BIO1113, "C-"), R("course", "Chemistry", CHEM1, "C-"),
         R("course", "English composition", "ENGLISH 1110.01; ENGLISH 1110.02", "C-"), R("course", "Math: MATH 1148 or higher", M1148, "C-"),
         R("course", "Medical terminology", "HTHRHSC 2500", "C-"), R("course", "Physics", "PHYSICS 1200", "C-"),
         R("course", "Psychology", "PSYCH 1100", "C-"), R("course", "Human anatomy", ANAT, "C-"), R("course", "Human physiology", PHYS_, "C-"),
         R("course", "Microbiology", "MICRBIO 4000.01; MICRBIO 4000.02", "C-"), R("course", "Statistics", "STAT 1450.01; STAT 1450.02", "C-"),
         R("experience", "Activity and Experience Record (volunteer or shadowing)", required=False),
     ]},
    {"id": "adm-cph-bsph", "name": "Bachelor of Science in Public Health (BSPH)", "college": CPH, "level": "undergraduate",
     "credential": "BSPH", "program_id": "cph-bsph", "aliases": ["public health", "bsph", "epidemiology major"],
     "admission_type": "Direct admission from high school; Ohio State students change majors.", "min_gpa": 2.5, "prerequisite_grade": "C",
     "deadlines": "First-year: Common App early action Nov. 1, regular Jan. 15. Major changes any time.",
     "application": "Email cph@osu.edu or call 614-292-8350 for a major-change appointment.", "program_length": "4 years, 121 credit hours",
     "source_url": "https://cph.osu.edu/future-students/undergraduate-admissions",
     "requirements": [
         R("gpa", "2.5 GPA and 12 graded hours (to change into the major)"),
         R("course", "Critical Issues in Global Public Health", "PUBHLTH 2010; PUBHLTH 2010H", "C",
           "Without it (or the GPA) you can join the public health pre-major."),
     ]},
    {"id": "adm-phr-bsps", "name": "Bachelor of Science in Pharmaceutical Sciences (BSPS)", "college": PHR, "level": "undergraduate",
     "credential": "BS", "program_id": "phr-bsps", "aliases": ["pharmaceutical sciences", "bsps", "pre-pharmacy", "prepharmacy"],
     "admission_type": "Direct: choose Pharmaceutical Sciences on your Ohio State application.",
     "program_length": "4 years, 121 credit hours", "source_url": "https://pharmacy.osu.edu/education/undergraduate-programs/bachelor-science-pharmaceutical-sciences-bsps/admissions",
     "requirements": [R("application", "Admission to Ohio State with Pharmaceutical Sciences as your major"),
                      R("application", "Early Assurance Program (optional): apply and interview as an incoming first-year",
                        notes="Guarantees a PharmD seat if you keep a 3.0 GPA, finish PharmD prerequisites with C- or higher, "
                              "pass a final interview and take PHR 2510/2511H.", required=False)]},
    {"id": "adm-den-bsdh", "name": "Dental Hygiene (BS, entry level)", "college": DEN, "level": "undergraduate", "credential": "BSDH",
     "program_id": "den-bsdh", "aliases": ["dental hygiene", "dental hygienist", "bsdh", "pre-dental hygiene"],
     "admission_type": "Selective; apply in autumn of year 2 for autumn of year 3; interviews.", "min_gpa": 2.7, "min_science_gpa": 2.5,
     "prerequisite_grade": "C-", "admitted_profile": "Admitted students average a 3.5 cumulative and 3.3 science GPA; most "
     "competitive above 3.2 / 3.0.", "deadlines": "Application Dec. 1, 2026 - Feb. 9, 2027; interviews April 2027; offers May 2027.",
     "experience": "20 hours observing two or more dental hygienists in two or more practices (one general practice).",
     "program_length": "4 years (2 + 2)", "source_url": DH_URL,
     "notes": "To declare the pre-major: 2.7 Ohio State GPA, 12 graded hours, meet a DHY advisor (4 hours of observation recommended).",
     "requirements": [
         R("gpa", "2.7 cumulative GPA and 2.5 science GPA"), R("experience", "20 hours observing dental hygienists"),
         R("course", "Human anatomy", ANAT, "C-", timing="By the end of autumn, year 2"),
         R("course", "Biology", "BIOLOGY 1110; BIOLOGY 1101; BIOLOGY 1113", "C-", timing="By the end of autumn, year 2"),
         R("course", "Chemistry", "CHEM 1110; CHEM 1210; CHEM 1206+CHEM 1208", "C-", timing="By the end of autumn, year 2"),
         R("course", "English composition", "ENGLISH 1110.01; ENGLISH 1110.02", "C-", timing="By the end of autumn, year 2"),
         R("course", "Math", "MATH 1148; MATH 1116; MATH 1150", "C-", timing="By the end of autumn, year 2"),
         R("course", "Psychology", "PSYCH 1100", "C-", timing="By the end of autumn, year 2"),
         R("course", "Human physiology", PHYS_, "C-", timing="By the end of spring before the program"),
         R("course", "Human nutrition", "HUMNNTR 2210; HUMNNTR 2310; HUMNNTR 2410", "C-", timing="By the end of spring before the program"),
         R("course", "Microbiology", "MICRBIO 4000.01; MICRBIO 4000.02", "C-", timing="By the end of spring before the program"),
         R("course", "Sociology", "SOCIOL 1101; SOCIOL 1102; RURLSOC 1500", "C-", timing="By the end of spring before the program"),
     ]},

    # --- Graduate and professional programs (pre-health paths) ---
    {"id": "adm-md", "name": "Doctor of Medicine (MD)", "college": MED, "level": "professional", "credential": "MD",
     "aliases": ["md", "m.d.", "medical school", "med school", "pre-med", "premed", "pre-medicine", "physician", "doctor of medicine"],
     "admission_type": "AMCAS application, then a secondary application by invitation; interviews August-March. Tracks: Regular MD, "
                       "MSTP (MD/PhD), Three-Year Primary Care Track (PCT), Community Medicine Track (CMT); MedPath.",
     "prerequisite_grade": "C-",
     "admitted_profile": "Entering Class of 2026: GPA 3.86, science GPA 3.81, MCAT 513; 10,116 applications, 675 interviewed, 214 "
                         "entrants; 56% Ohio residents; 100% did research. (Averages, not cutoffs.)",
     "tests": "MCAT required, taken within three years (for 2027 entry: Jan. 1, 2023 - Sept. 30, 2026).",
     "experience": "Clinical experience, community service, research, and leadership are expected (no set hours).",
     "deadlines": "2026-27 cycle: AMCAS primary Nov. 2, 2026 (MSTP Oct. 1); secondary Dec. 1, 2026 (PCT Nov. 16; MSTP Oct. 1). "
                  "Decisions from Oct. 15. Commit to Enroll by June 25, 2027.",
     "application": "AMCAS, then the OSUCOM secondary ($80) at applymedicine.osu.edu.",
     "program_length": "4 years (PCT 3 years)", "notes": "Any major; a bachelor's degree is required by the first day. Premedical "
     "courses must be within ten years of enrollment. Online lecture courses are considered; labs must be in person.",
     "source_url": "https://medicine.osu.edu/education/md/admissions/before-you-apply/requirements",
     "requirements": [
         R("course", "Biology: two semesters", "BIOLOGY 1113+BIOLOGY 1114; BIOLOGY 1113H+BIOLOGY 1114H", "C-"),
         R("course", "General chemistry with lab: two semesters", "CHEM 1210+CHEM 1220; CHEM 1610+CHEM 1620; CHEM 1910H+CHEM 1920H", "C-"),
         R("course", "Organic chemistry: two semesters with a year of lab", "CHEM 2510+CHEM 2520; CHEM 2610+CHEM 2620; CHEM 2910H+CHEM 2920H",
           "C-", "Ohio State labs: CHEM 2540 + 2550."),
         R("course", "Biochemistry: one course", "BIOCHEM 4511; BIOCHEM 5613; PHR 3200", "C-"),
         R("course", "Physics with lab: two semesters", "PHYSICS 1200+PHYSICS 1201; PHYSICS 1250+PHYSICS 1251", "C-"),
         R("course", "Anatomy", ANAT, None, required=False),
         R("other", "Writing/speech, social sciences (psychology, sociology), humanities, cultural studies, ethics",
           "PSYCH 1100; SOCIOL 1101", required=False),
         R("test", "MCAT within three years of applying"),
         R("application", "Two academic letters (one from a BCPM science professor; a premed committee letter counts)"),
         R("experience", "Clinical, service, research and leadership experience", required=False),
     ]},
    {"id": "adm-pharmd", "name": "Doctor of Pharmacy (PharmD)", "college": PHR, "level": "professional", "credential": "PharmD",
     "aliases": ["pharmd", "pharm.d", "pharmacy school", "pharmacist", "pre-pharmacy", "doctor of pharmacy"],
     "admission_type": "PharmCAS plus Ohio State supplemental application; rolling review; interview required.", "min_gpa": 2.7,
     "prerequisite_grade": "C-", "admitted_profile": "Recent admits: cumulative GPA about 3.4-3.5 (range 3.0-4.0), science GPA about 3.3.",
     "tests": "No PCAT listed.", "deadlines": "Autumn 2027 cohort: priority Nov. 1, 2026 (transcripts by then), final March 1, 2027. "
     "Interviews September-March (in person September-December).",
     "program_length": "4 years", "notes": "A bachelor's degree in any subject is required before starting. Early Assurance and the "
     "combined BSPS/PharmD are options for Ohio State BSPS students.",
     "source_url": "https://pharmacy.osu.edu/education/doctor-pharmacy/pharmd-admissions",
     "requirements": [
         R("other", "Bachelor's degree (any subject) before matriculation"), R("gpa", "2.7 cumulative GPA (all institutions)"),
         R("course", "Introductory biology with lab", "BIOLOGY 1113; BIOLOGY 1113H", "C-"),
         R("course", "General chemistry with labs (2)", "CHEM 1210+CHEM 1220", "C-"),
         R("course", "Organic chemistry (2) with lab", "CHEM 2510+CHEM 2540+CHEM 2520", "C-"),
         R("course", "Precalculus", "MATH 1150; MATH 1148+MATH 1149; MATH 1120+MATH 1121", "C-"),
         R("course", "Statistics", "STAT 1450; STAT 1350", "C-"), R("course", "Microbiology with lab", "MICRBIO 4000.01; MICRBIO 4000.02", "C-"),
         R("course", "Biochemistry", "BIOCHEM 4511; BIOCHEM 5613+BIOCHEM 5614; PHR 3200", "C-"),
         R("course", "Human physiology", "EEOB 2520; PHR 3100; PHYSIO 3200; PHYSIO 3101+PHYSIO 3102", "C-"),
         R("application", "Interview (40-minute individual interview)"),
     ]},
    {"id": "adm-dds", "name": "Doctor of Dental Surgery (DDS)", "college": DEN, "level": "professional", "credential": "DDS",
     "aliases": ["dds", "dental school", "dentist", "pre-dental", "predental", "dentistry"],
     "admission_type": "AADSAS application, then a supplemental application and interview if minimums are met.",
     "min_gpa": 3.0, "min_science_gpa": 3.0, "prerequisite_grade": "C",
     "tests": "DAT required (within three years): Academic Average 370+, Perceptual Ability 360+, Survey of Natural Sciences 380+. "
              "Canadian DAT not accepted.",
     "experience": "At least 40 hours of dental observation/experience.",
     "deadlines": "AADSAS complete, verified and sent by Oct. 1; letters by Oct. 1.",
     "program_length": "4 years", "notes": "8 of the 12 prerequisites must be done before applying, all before classes start; "
     "science prerequisites within 10 years. 60+ semester hours at an accredited school. GPA exceptions: 3.5 in an advanced degree "
     "or in the last 45 hours.", "source_url": "https://dentistry.osu.edu/academics/programs/doctor-dental-surgery/dds-application-process",
     "requirements": [
         R("gpa", "3.0 total GPA and 3.0 science GPA"), R("test", "DAT: AA 370, PAT 360, SNS 380 minimums"),
         R("experience", "40 hours of dental observation"),
         R("application", "Two to four letters through AADSAS (one from a college faculty member)"),
         R("course", "Anatomy", "ANATOMY 2300; ANATOMY 3300; EEOB 2510; EEOB 2511", "C"),
         R("course", "Physiology", "PHYSIO 3200; EEOB 2520; PHR 3100", "C"),
         R("course", "Biochemistry", "BIOCHEM 4511; PHR 3200", "C"),
         R("course", "Biology (two semesters)", "BIOLOGY 1113+BIOLOGY 1114", "C"),
         R("course", "General chemistry (two semesters)", "CHEM 1210+CHEM 1220; CHEM 1206+CHEM 1208+CHEM 1220", "C"),
         R("course", "Organic chemistry (two semesters)", "CHEM 2510+CHEM 2520", "C"),
         R("course", "English composition", "ENGLISH 1110.01", "C"),
         R("course", "Microbiology", "MICRBIO 4000.01; MICRBIO 4000.02", "C"),
         R("course", "Physics", "PHYSICS 1200", "C"),
     ]},
    {"id": "adm-mph", "name": "Master of Public Health (MPH)", "college": CPH, "level": "graduate", "credential": "MPH",
     "aliases": ["mph", "master of public health", "public health graduate", "bsph/mph", "bsph-mph"],
     "admission_type": "SOPHAS application plus Ohio State supplemental ($60); seven MPH specializations.",
     "tests": "GRE optional.", "deadlines": "Priority Dec. 1; MPH and MS regular deadline May 15.",
     "application": "SOPHAS (three letters of recommendation, personal statement).", "program_length": "2 years (or BSPH/MPH in 5 years)",
     "notes": "Combined BSPH/MPH: meet a CPH advisor a year ahead, 90 hours and a 3.5 GPA; no preference for Ohio State BSPH students.",
     "source_url": "https://cph.osu.edu/future-students/graduate-admissions",
     "requirements": [R("other", "Bachelor's degree"), R("application", "Three letters of recommendation and a program-specific statement"),
                      R("test", "GRE optional", required=False)]},
    {"id": "adm-dnp", "name": "BSN to Doctor of Nursing Practice (DNP)", "college": NUR, "level": "graduate", "credential": "DNP",
     "aliases": ["dnp", "doctor of nursing practice", "nurse practitioner", "np program", "crna", "nurse anesthesia"],
     "admission_type": "Graduate application; specialty tracks (nurse practitioner tracks, nurse-midwifery, nurse anesthesia...).",
     "min_gpa": 3.0, "deadlines": "Autumn 2027: Oct. 16, 2026 and March 1, 2027 (nurse anesthesia: Sept. 16, 2026).",
     "experience": "Nurse anesthesia: one year of full-time critical care RN experience within two years, and a 3.2 physical science GPA.",
     "program_length": "3 years full-time / 4 part-time (79-92 credit hours); nurse anesthesia 36 months",
     "source_url": "https://nursing.osu.edu/degrees-programs/bsn-doctor-nursing-practice-dnp",
     "requirements": [R("other", "BSN or MSN from a CCNE/ACEN/CNEA program by Aug. 1"),
                      R("other", "Active, unencumbered RN license by Aug. 1"), R("gpa", "3.0 GPA in the most recent degree (lower considered)")]},
    {"id": "adm-gemsn", "name": "Graduate Entry Master of Science in Nursing", "college": NUR, "level": "graduate", "credential": "MS in Nursing",
     "aliases": ["graduate entry", "direct entry msn", "gemsn", "msn"],
     "admission_type": "For non-nursing bachelor's holders: 5 pre-licensure semesters, NCLEX, then a specialty.", "min_gpa": 3.0,
     "prerequisite_grade": "B-", "deadlines": "Summer 2027: Oct. 16, 2026 and March 1, 2027.", "program_length": "3 years (96-116 credit hours)",
     "source_url": "https://nursing.osu.edu/degrees-programs/graduate-entry-master-science-nursing",
     "requirements": [
         R("other", "Non-nursing bachelor's degree"), R("gpa", "3.0 cumulative GPA"),
         R("course", "Human anatomy", "ANATOMY 2220; ANATOMY 2300; ANATOMY 3300; EEOB 2510; EEOB 2511", "B-"),
         R("course", "Human physiology", "EEOB 2520; PHR 3100; PHYSIO 3200; PHYSIO 3101+PHYSIO 3102", "B-"),
         R("course", "Human nutrition", "HUMNNTR 2210; HUMNNTR 2310; HUMNNTR 2410; MEDDIET 3100", "B-"),
         R("course", "Microbiology", "MICRBIO 4000.01; MICRBIO 4000.02; MICRBIO 4100", "B-"),
         R("course", "Pharmacology", "BIOPHRM 5600; HTHRHSC 5510; NURSING 2470; PHR 2010; PHR 4000; PHR 5010", "B-"),
         R("other", "Other prerequisites on the program page (confirm the full list with the College of Nursing)", required=False),
     ]},
    {"id": "adm-otd", "name": "Doctor of Occupational Therapy (OTD)", "college": MED, "level": "graduate", "credential": "OTD",
     "aliases": ["otd", "occupational therapy", "pre-ot", "ot school"],
     "admission_type": "Highly competitive; bachelor's degree in any major.", "min_gpa": 3.0,
     "experience": "At least 20 documented hours of practical experience (observation, volunteer or work) in an OT setting.",
     "source_url": "https://hrs.osu.edu/academics/graduate-programs/clinical-doctorate-in-occupational-therapy/admissions-details",
     "notes": "Have prerequisites evaluated by emailing unofficial transcripts to HRSGraduateStudentServices@osumc.edu.",
     "requirements": [
         R("other", "Bachelor's degree, all prerequisites done before starting"), R("gpa", "3.00 overall GPA minimum"),
         R("experience", "20 hours of OT observation/volunteer/work experience"),
         R("course", "Abnormal psychology", "PSYCH 3331"), R("course", "Introductory biology", "BIOLOGY 1113; BIOLOGY 1101"),
         R("course", "Introductory sociology", "SOCIOL 1101; SOCIOL 1102; RURLSOC 1500"),
         R("course", "Human anatomy (lab recommended)", ANAT), R("course", "Human physiology", PHYS_),
         R("course", "Intermediate or technical writing", "ENGLISH 3304; ENGLISH 3305"),
         R("course", "Statistics", "STAT 1350.01; STAT 1450; STAT 2480"), R("course", "Medical terminology", "HTHRHSC 2500; CLAS 2010"),
     ]},
    {"id": "adm-dpt", "name": "Doctor of Physical Therapy (DPT)", "college": MED, "level": "graduate", "credential": "DPT",
     "aliases": ["dpt", "physical therapy", "pre-pt", "pt school", "physical therapist"],
     "admission_type": "PTCAS plus supplemental application; multiple individual interviews.",
     "admitted_profile": "2022-23 admits: average cumulative GPA 3.8 (range 3.10-4.00), science/math prerequisite GPA 3.7 "
                         "(3.00-4.00), content prerequisite GPA 3.88.",
     "deadlines": "PTCAS early action Aug. 1; final deadline (PTCAS and supplemental) Sept. 1.",
     "source_url": "https://hrs.osu.edu/academics/graduate-programs/clinical-doctorate-in-physical-therapy/admissions-details",
     "notes": "BuckAI doesn't have the DPT's course-by-course prerequisite list; check PTCAS and the program, and see a pre-PT advisor.",
     "requirements": [R("other", "Bachelor's degree and the DPT's science/math and content prerequisites (confirm the list with the program)"),
                      R("application", "PTCAS application and interviews")]},
    {"id": "adm-mat", "name": "Master of Athletic Training (MAT)", "college": MED, "level": "graduate", "credential": "MAT",
     "aliases": ["athletic training", "athletic trainer", "mat program"],
     "admission_type": "Graduate admission (Ohio State replaced the BS in Athletic Training with the MAT).",
     "source_url": "https://hrs.osu.edu/academics/graduate-programs/master-of-athletic-training",
     "notes": "There's no undergraduate athletic training major any more; students take a related bachelor's (e.g. Health Sciences "
              "or Kinesiology) and apply to the MAT. BuckAI doesn't have the MAT's prerequisite list; confirm with the program.",
     "requirements": [R("other", "Bachelor's degree and MAT prerequisites (confirm with the program)")]},
    {"id": "adm-mdn", "name": "Master of Dietetics and Nutrition (MDN)", "college": MED, "level": "graduate", "credential": "MDN",
     "aliases": ["dietetics", "dietitian", "medical dietetics", "registered dietitian", "rdn", "mdn"],
     "admission_type": "Graduate admission; bachelor's in any major.", "program_length": "2 years (coursework + internships)",
     "source_url": "https://hrs.osu.edu/academics/graduate-programs/master-of-dietetics-and-nutrition",
     "notes": "Medical Dietetics is now this master's (SHRS with EHE Human Nutrition); graduates can take the RDN exam. Students who "
              "finished a didactic program in dietetics may get credit for up to 20% of the curriculum. BuckAI doesn't have its "
              "prerequisite list; confirm with the program.",
     "requirements": [R("other", "Bachelor's degree and MDN prerequisites (confirm with the program)")]},
]


def admissions_sql():
    ids = ", ".join(sql(a["id"]) for a in ADMISSIONS)
    cols = ["id", "name", "college", "level", "credential", "program_id", "aliases", "admission_type", "min_gpa", "min_science_gpa",
            "admitted_profile", "prerequisite_grade", "tests", "experience", "deadlines", "application", "program_length", "notes",
            "source_url", "sort_order"]
    rows, reqs = [], []
    for i, a in enumerate(ADMISSIONS):
        rows.append("(" + ", ".join(sql(a.get(k)) if k not in ("aliases", "sort_order") else (sql(a.get(k, [])) if k == "aliases" else str(i))
                                    for k in cols) + ")")
        for j, r in enumerate(a["requirements"]):
            reqs.append("(" + ", ".join(sql(v) for v in (a["id"], j, r["category"], r["requirement"], r["osu_courses"], r["min_grade"],
                                                         r["required"], r["timing"], r["notes"])) + ")")
    return "\n".join([
        "-- Generated by scripts/health_requirements.py (admissions). Edit that file, not this one.",
        "begin;",
        f"delete from public.admission_programs where id not in ({ids});",
        f"delete from public.admission_requirements where admission_id in ({ids});",
        f"insert into public.admission_programs ({', '.join(cols)}) values\n" + ",\n".join(rows) +
        "\non conflict (id) do update set " + ", ".join(f"{c} = excluded.{c}" for c in cols if c != "id") + ";",
        "insert into public.admission_requirements (admission_id, sort_order, category, requirement, osu_courses, min_grade, required, "
        "timing, notes) values\n" + ",\n".join(reqs) + ";",
        "commit;",
    ])


def check():
    """Sanity checks: unique ids, program_ids that exist, every course code well-formed."""
    progs = [p for ps in BY_COLLEGE.values() for p in ps] + [m for ms in MINORS_BY_COLLEGE.values() for m in ms]
    ids = [p["id"] for p in progs]
    assert len(ids) == len(set(ids)), "duplicate program id"
    gids = [g["id"] for p in progs for g in p["groups"]]
    dup = {g for g in gids if gids.count(g) > 1}
    assert not dup, f"duplicate group ids {dup}"
    for a in ADMISSIONS:
        assert a.get("program_id") in (None, *ids), a["id"]
        for r in a["requirements"]:
            for c in r["osu_courses"]:
                for part in c.split("+"):
                    assert re.fullmatch(r"[A-Z]{2,8} \d{4}(\.\d{2})?H?", part), (a["id"], part)
    for p in progs:
        for g in p["groups"]:
            for c in g["courses"]:
                assert re.fullmatch(r"[A-Z]{2,8} \d{4}(\.\d{2})?[A-Z]?", c["code"]), (p["id"], c["code"])


def main():
    check()
    scope = sys.argv[1] if len(sys.argv) > 1 else "degree"
    if scope == "degree":
        parts = [build(ps, "degree", 600 + 50 * i, college=col, script="health_requirements.py", catalog=f"{col} (current)",
                       offerings={}) for i, (col, ps) in enumerate(BY_COLLEGE.items())]
        print("\n\n".join(parts))
    elif scope == "minors":
        parts = [build(ms, "minors", 900 + 20 * i, college=col, script="health_requirements.py", catalog=f"{col} minors (current)",
                       offerings={}) for i, (col, ms) in enumerate(MINORS_BY_COLLEGE.items())]
        print("\n\n".join(parts))
    elif scope == "admissions":
        print(admissions_sql())
    else:
        sys.exit("usage: health_requirements.py degree|minors|admissions")


if __name__ == "__main__":
    main()
