-- Students can only request after-hours access to buildings that belong to their own college.
-- building_colleges mirrors BUILDING_COLLEGE in src/lib/buildingAccess.ts (keep them in sync); buildings
-- no college runs aren't listed, so nobody can request them. Existing requests are left as they are.
create table public.building_colleges (
  building_id text primary key,
  college text not null
);
alter table public.building_colleges enable row level security;
create policy "Anyone reads building colleges" on public.building_colleges for select using (true);

insert into public.building_colleges (building_id, college) values
  ('mason', 'Fisher College of Business'),
  ('fisher', 'Fisher College of Business'),
  ('gerlach', 'Fisher College of Business'),
  ('schoenbaum', 'Fisher College of Business'),
  ('pfahl', 'Fisher College of Business'),
  ('blackwell-academic', 'Fisher College of Business'),
  ('dreese', 'College of Engineering'),
  ('caldwell', 'College of Engineering'),
  ('baker-systems', 'College of Engineering'),
  ('scott-lab', 'College of Engineering'),
  ('bolz', 'College of Engineering'),
  ('hitchcock', 'College of Engineering'),
  ('smith-lab', 'College of Engineering'),
  ('fontana', 'College of Engineering'),
  ('watts', 'College of Engineering'),
  ('macquigg', 'College of Engineering'),
  ('cee-building', 'College of Engineering'),
  ('car-building', 'College of Engineering'),
  ('knowlton', 'College of Engineering'),
  ('mendenhall', 'College of Arts and Sciences'),
  ('orton', 'College of Arts and Sciences'),
  ('mcpherson', 'College of Arts and Sciences'),
  ('celeste', 'College of Arts and Sciences'),
  ('newman-wolfrom', 'College of Arts and Sciences'),
  ('evans', 'College of Arts and Sciences'),
  ('timashev', 'College of Arts and Sciences'),
  ('hughes', 'College of Arts and Sciences'),
  ('university-hall', 'College of Arts and Sciences'),
  ('derby', 'College of Arts and Sciences'),
  ('hagerty', 'College of Arts and Sciences'),
  ('denney', 'College of Arts and Sciences'),
  ('dulles', 'College of Arts and Sciences'),
  ('hopkins', 'College of Arts and Sciences'),
  ('hayes', 'College of Arts and Sciences'),
  ('journalism', 'College of Arts and Sciences'),
  ('townshend', 'College of Arts and Sciences'),
  ('sullivant', 'College of Arts and Sciences'),
  ('drake', 'College of Arts and Sciences'),
  ('prb', 'College of Arts and Sciences'),
  ('jennings', 'College of Arts and Sciences'),
  ('aronoff', 'College of Arts and Sciences'),
  ('bio-sciences', 'College of Arts and Sciences'),
  ('riffe', 'College of Arts and Sciences'),
  ('math-building', 'College of Arts and Sciences'),
  ('cockins', 'College of Arts and Sciences'),
  ('arps', 'College of Arts and Sciences'),
  ('ag-admin', 'College of Food, Agricultural, and Environmental Sciences'),
  ('animal-science', 'College of Food, Agricultural, and Environmental Sciences'),
  ('ag-eng', 'College of Food, Agricultural, and Environmental Sciences'),
  ('kottman', 'College of Food, Agricultural, and Environmental Sciences'),
  ('howlett', 'College of Food, Agricultural, and Environmental Sciences'),
  ('parker-food', 'College of Food, Agricultural, and Environmental Sciences'),
  ('plumb', 'College of Food, Agricultural, and Environmental Sciences'),
  ('dakan', 'College of Food, Agricultural, and Environmental Sciences'),
  ('waterman', 'College of Food, Agricultural, and Environmental Sciences'),
  ('meiling', 'College of Medicine'),
  ('graves', 'College of Medicine'),
  ('hamilton', 'College of Medicine'),
  ('brt', 'College of Medicine'),
  ('atwell', 'College of Medicine'),
  ('newton', 'College of Nursing'),
  ('cunz', 'College of Public Health'),
  ('postle', 'College of Dentistry'),
  ('parks', 'College of Pharmacy'),
  ('vmab', 'College of Veterinary Medicine'),
  ('page', 'John Glenn College of Public Affairs'),
  ('drinko', 'Moritz College of Law'),
  ('stillman', 'College of Social Work'),
  ('ramseyer', 'College of Education and Human Ecology'),
  ('campbell', 'College of Education and Human Ecology');

drop policy "Students add their own access requests" on public.building_access_requests;
create policy "Students add access requests for their college's buildings"
  on public.building_access_requests for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.building_colleges bc
      join public.student_profiles sp on sp.user_id = (select auth.uid())
      where bc.building_id = building_access_requests.building_id
        and bc.college = btrim(sp.college)
    )
  );

-- A request can't be moved to another building after it's saved (that would skip the college check).
create or replace function public.lock_access_request_building()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.building_id is distinct from old.building_id or new.building_name is distinct from old.building_name then
    raise exception 'An access request can''t be moved to another building; make a new request instead.';
  end if;
  return new;
end;
$$;
create trigger lock_access_request_building
  before update on public.building_access_requests
  for each row execute function public.lock_access_request_building();
