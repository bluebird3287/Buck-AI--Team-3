-- Admission requirements for programs a student applies into: undergraduate majors with a separate admission step
-- (BSN, SHRS majors, Dental Hygiene...) and the graduate/professional programs pre-health students ask about (MD, PharmD,
-- DDS, DNP, MPH, OTD, DPT...). Seeded by scripts/health_requirements.py (admissions). Public reference data: anyone can
-- read it, nobody writes through the API.

create table public.admission_programs (
  id text primary key,
  name text not null,
  college text not null,
  level text not null check (level in ('undergraduate', 'graduate', 'professional')),
  credential text,                                   -- 'BSN', 'MD', 'PharmD', ...
  program_id text references public.programs (id) on delete set null,  -- the BuckAI degree it admits to, if any
  aliases text[] not null default '{}',              -- words students use for it ('bsn', 'pre-med', 'dental school')
  admission_type text,                               -- direct, secondary/competitive, AMCAS + secondary, ...
  min_gpa numeric(3, 2),                             -- published minimum cumulative GPA
  min_science_gpa numeric(3, 2),
  admitted_profile text,                             -- averages of recent admits (not cutoffs)
  prerequisite_grade text,                           -- minimum grade in prerequisite courses ('C-', 'C+', 'B-')
  tests text,                                        -- MCAT, DAT, GRE ...
  experience text,                                   -- observation / clinical / shadowing hours
  deadlines text,
  application text,
  program_length text,
  notes text,
  source_url text not null,
  sort_order int not null default 0
);

-- One requirement of an admission program. osu_courses: Ohio State courses that satisfy it (any one; 'A+B' = both).
create table public.admission_requirements (
  id bigint generated always as identity primary key,
  admission_id text not null references public.admission_programs (id) on delete cascade,
  sort_order int not null default 0,
  category text not null check (category in ('course', 'gpa', 'test', 'experience', 'application', 'other')),
  requirement text not null,
  osu_courses text[] not null default '{}',
  min_grade text,
  required boolean not null default true,            -- false = recommended / optional
  timing text,                                       -- when it must be done
  notes text
);

create index on public.admission_programs (program_id);
create index on public.admission_requirements (admission_id);

alter table public.admission_programs enable row level security;
alter table public.admission_requirements enable row level security;
create policy "Admission requirements are public" on public.admission_programs for select to anon, authenticated using (true);
create policy "Admission requirements are public" on public.admission_requirements for select to anon, authenticated using (true);
