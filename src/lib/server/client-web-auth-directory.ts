import type { SupabaseClient, User } from "@supabase/supabase-js";

type AuthSummary = {
  id: string;
  email: string | null;
  phone: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  banned_until: string | null;
  user_metadata: Record<string, unknown> | null;
};

const AUTH_CACHE_TTL_MS = 30_000;
let authUsersCache: { expiresAt: number; users: AuthSummary[] } | null = null;
let authUsersRequest: Promise<AuthSummary[]> | null = null;

export function isBlocked(user: AuthSummary | null) {
  return Boolean(user?.banned_until && Date.parse(user.banned_until) > Date.now());
}

export function publicAuthUser(user: User): AuthSummary {
  return {
    id: user.id,
    email: user.email || null,
    phone: user.phone || null,
    created_at: user.created_at || null,
    last_sign_in_at: user.last_sign_in_at || null,
    banned_until: user.banned_until || null,
    user_metadata: user.user_metadata || null,
  };
}

export async function listAllAuthUsers(admin: SupabaseClient, fresh = false) {
  if (!fresh && authUsersCache && authUsersCache.expiresAt > Date.now()) return authUsersCache.users;
  if (!fresh && authUsersRequest) return authUsersRequest;

  authUsersRequest = (async () => {
    const users: AuthSummary[] = [];
    const perPage = 200;
    for (let page = 1; page <= 50; page += 1) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
      if (error) throw error;
      const batch = (data?.users || []).map(publicAuthUser);
      users.push(...batch);
      if (batch.length < perPage) break;
    }
    authUsersCache = { expiresAt: Date.now() + AUTH_CACHE_TTL_MS, users };
    return users;
  })();

  try {
    return await authUsersRequest;
  } finally {
    authUsersRequest = null;
  }
}

export function invalidateAuthUsersCache() {
  authUsersCache = null;
}

export type { AuthSummary };
