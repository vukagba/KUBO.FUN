-- Keep public reads separate from owner-only writes to avoid overlapping permissive policies.
drop policy if exists "Users manage their own social profile" on public.kubofun_social_profiles;
create policy "Owners insert social profiles" on public.kubofun_social_profiles for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Owners update social profiles" on public.kubofun_social_profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Owners delete social profiles" on public.kubofun_social_profiles for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Users manage their own follows" on public.kubofun_social_follows;
create policy "Followers insert follows" on public.kubofun_social_follows for insert to authenticated with check ((select auth.uid()) = follower_user_id);
create policy "Followers delete follows" on public.kubofun_social_follows for delete to authenticated using ((select auth.uid()) = follower_user_id);

drop policy if exists "Authors manage their own theses" on public.kubofun_token_theses;
create policy "Authors insert theses" on public.kubofun_token_theses for insert to authenticated with check ((select auth.uid()) = author_user_id);
create policy "Authors update theses" on public.kubofun_token_theses for update to authenticated using ((select auth.uid()) = author_user_id) with check ((select auth.uid()) = author_user_id);
create policy "Authors delete theses" on public.kubofun_token_theses for delete to authenticated using ((select auth.uid()) = author_user_id);

drop policy if exists "Authors manage their own comments" on public.kubofun_thesis_comments;
create policy "Authors insert comments" on public.kubofun_thesis_comments for insert to authenticated with check ((select auth.uid()) = author_user_id);
create policy "Authors update comments" on public.kubofun_thesis_comments for update to authenticated using ((select auth.uid()) = author_user_id) with check ((select auth.uid()) = author_user_id);
create policy "Authors delete comments" on public.kubofun_thesis_comments for delete to authenticated using ((select auth.uid()) = author_user_id);

drop policy if exists "Users manage their own thesis likes" on public.kubofun_thesis_likes;
create policy "Users insert thesis likes" on public.kubofun_thesis_likes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users delete thesis likes" on public.kubofun_thesis_likes for delete to authenticated using ((select auth.uid()) = user_id);
