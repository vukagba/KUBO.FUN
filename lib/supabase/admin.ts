import "server-only";

import { createServerClient } from "@supabase/ssr";

export function createSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Wallet sign-in is not configured. Set the Supabase URL and server-only service-role key.");
  }
  return createServerClient(url, serviceRoleKey, {
    cookies: { getAll: () => [], setAll: () => {} },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
