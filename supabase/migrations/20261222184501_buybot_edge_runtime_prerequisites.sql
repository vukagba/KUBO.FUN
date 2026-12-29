-- Kubofun BuyBot hosted runtime prerequisites.
-- This migration only enables scheduling/HTTP extensions. It does not touch
-- existing Kubofun factory, launch, trading, or BuyBot data.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
