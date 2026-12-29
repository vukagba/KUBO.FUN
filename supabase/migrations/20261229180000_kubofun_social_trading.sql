-- KuboFun Social Trading: profiles, follows, theses, comments and reactions.
create table if not exists public.kubofun_social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text,
  display_name text,
  avatar_url text,
  bio text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kubofun_social_username_format check (username is null or username ~ '^[a-zA-Z0-9_]{3,24}$'),
  constraint kubofun_social_display_name_length check (display_name is null or char_length(display_name) <= 40),
  constraint kubofun_social_bio_length check (char_length(bio) <= 280)
);
create unique index if not exists kubofun_social_profiles_username_lower_uidx
  on public.kubofun_social_profiles (lower(username)) where username is not null;

create table if not exists public.kubofun_social_follows (
  follower_user_id uuid not null references auth.users(id) on delete cascade,
  followed_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_user_id, followed_user_id),
  constraint kubofun_social_no_self_follow check (follower_user_id <> followed_user_id)
);
create index if not exists kubofun_social_follows_followed_idx on public.kubofun_social_follows (followed_user_id, created_at desc);

create table if not exists public.kubofun_token_theses (
  id uuid primary key default gen_random_uuid(),
  token_address text not null,
  author_user_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kubofun_token_theses_body_length check (char_length(trim(body)) between 1 and 1200),
  constraint kubofun_token_theses_address_format check (token_address ~ '^0x[0-9a-fA-F]{1,64}$')
);
create index if not exists kubofun_token_theses_token_created_idx on public.kubofun_token_theses (lower(token_address), created_at desc);
create index if not exists kubofun_token_theses_author_created_idx on public.kubofun_token_theses (author_user_id, created_at desc);

create table if not exists public.kubofun_thesis_comments (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid not null references public.kubofun_token_theses(id) on delete cascade,
  author_user_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  constraint kubofun_thesis_comments_body_length check (char_length(trim(body)) between 1 and 800)
);
create index if not exists kubofun_thesis_comments_thesis_created_idx on public.kubofun_thesis_comments (thesis_id, created_at asc);

create table if not exists public.kubofun_thesis_likes (
  thesis_id uuid not null references public.kubofun_token_theses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (thesis_id, user_id)
);
create index if not exists kubofun_thesis_likes_user_created_idx on public.kubofun_thesis_likes (user_id, created_at desc);

alter table public.kubofun_social_profiles enable row level security;
alter table public.kubofun_social_follows enable row level security;
alter table public.kubofun_token_theses enable row level security;
alter table public.kubofun_thesis_comments enable row level security;
alter table public.kubofun_thesis_likes enable row level security;

drop policy if exists "Public can read social profiles" on public.kubofun_social_profiles;
create policy "Public can read social profiles" on public.kubofun_social_profiles for select using (true);
drop policy if exists "Users manage their own social profile" on public.kubofun_social_profiles;
create policy "Users manage their own social profile" on public.kubofun_social_profiles for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Public can read social follows" on public.kubofun_social_follows;
create policy "Public can read social follows" on public.kubofun_social_follows for select using (true);
drop policy if exists "Users manage their own follows" on public.kubofun_social_follows;
create policy "Users manage their own follows" on public.kubofun_social_follows for all using ((select auth.uid()) = follower_user_id) with check ((select auth.uid()) = follower_user_id);

drop policy if exists "Public can read token theses" on public.kubofun_token_theses;
create policy "Public can read token theses" on public.kubofun_token_theses for select using (true);
drop policy if exists "Authors manage their own theses" on public.kubofun_token_theses;
create policy "Authors manage their own theses" on public.kubofun_token_theses for all using ((select auth.uid()) = author_user_id) with check ((select auth.uid()) = author_user_id);

drop policy if exists "Public can read thesis comments" on public.kubofun_thesis_comments;
create policy "Public can read thesis comments" on public.kubofun_thesis_comments for select using (true);
drop policy if exists "Authors manage their own comments" on public.kubofun_thesis_comments;
create policy "Authors manage their own comments" on public.kubofun_thesis_comments for all using ((select auth.uid()) = author_user_id) with check ((select auth.uid()) = author_user_id);

drop policy if exists "Public can read thesis likes" on public.kubofun_thesis_likes;
create policy "Public can read thesis likes" on public.kubofun_thesis_likes for select using (true);
drop policy if exists "Users manage their own thesis likes" on public.kubofun_thesis_likes;
create policy "Users manage their own thesis likes" on public.kubofun_thesis_likes for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select on public.kubofun_social_profiles, public.kubofun_social_follows, public.kubofun_token_theses, public.kubofun_thesis_comments, public.kubofun_thesis_likes to anon, authenticated;
grant insert, update, delete on public.kubofun_social_profiles, public.kubofun_social_follows, public.kubofun_token_theses, public.kubofun_thesis_comments, public.kubofun_thesis_likes to authenticated;
grant all on public.kubofun_social_profiles, public.kubofun_social_follows, public.kubofun_token_theses, public.kubofun_thesis_comments, public.kubofun_thesis_likes to service_role;
