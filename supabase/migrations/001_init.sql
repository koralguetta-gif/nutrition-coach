-- Nutrition coach · single-user schema.
-- Every table has RLS on and no policies: only the edge function (service role) can read or write.

create table if not exists app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  created_at timestamptz not null default now()
);

create table if not exists profile (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  plan jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists weights (
  day date primary key,
  kg numeric(5,2) not null,
  source text not null default 'manual',
  created_at timestamptz not null default now()
);

create table if not exists meals (
  id bigint generated always as identity primary key,
  day date not null,
  eaten_at timestamptz not null default now(),
  description text not null,
  kcal int not null,
  protein_g numeric(6,1),
  carbs_g numeric(6,1),
  fat_g numeric(6,1)
);
create index if not exists meals_day_idx on meals (day);

create table if not exists health_daily (
  day date primary key,
  steps int,
  active_kcal int,
  resting_kcal int,
  exercise_min int,
  resting_hr int,
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  had_image boolean not null default false
);

create table if not exists notes (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  note text not null
);

alter table app_config enable row level security;
alter table sessions enable row level security;
alter table profile enable row level security;
alter table weights enable row level security;
alter table meals enable row level security;
alter table health_daily enable row level security;
alter table messages enable row level security;
alter table notes enable row level security;

-- 002: water tracking lives next to the daily watch numbers
alter table health_daily add column if not exists water_ml int;

-- 003: her own foods (labels, recipes, regular dishes)
create table if not exists foods (
  id bigint generated always as identity primary key,
  name text not null unique,
  per text not null default '100 גרם',
  kcal numeric(7,1) not null,
  protein_g numeric(6,1),
  carbs_g numeric(6,1),
  fat_g numeric(6,1),
  note text,
  updated_at timestamptz not null default now()
);
alter table foods enable row level security;

-- 004: knowledge the coach reads on demand, and daily token counters
create table if not exists knowledge (
  slug text primary key,
  title text not null,
  summary text not null,
  body text not null,
  auto_days int[] not null default '{}',
  updated_at timestamptz not null default now()
);
create table if not exists usage_daily (
  day date primary key,
  calls int not null default 0,
  input_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  output_tokens bigint not null default 0
);
alter table knowledge enable row level security;
alter table usage_daily enable row level security;
