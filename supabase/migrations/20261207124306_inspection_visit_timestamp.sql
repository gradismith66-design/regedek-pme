alter table public.pme_inspection_reports
  add column if not exists visited_at timestamptz;
