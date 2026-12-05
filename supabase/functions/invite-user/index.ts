// Supabase Edge Function: invite-user  (optional; the dashboard falls back to dashboard invites)
//
// Called by the owner's Users screen. Runs on Supabase's servers, so the service-role key never
// reaches a browser. Steps: verify the caller is signed in AND is the owner (public.wct_is_owner(),
// which honours the 2-step enforcement switch), record the invite (role + staff link), then send
// Supabase's invite email. The email links to <redirect_to>#token_hash=...&type=invite (PKCE-safe).
//
// Deployed Oct 5, 2026 (owner check via wct_is_owner() since the Oct 6 hardening; administrator role Oct 6) to YOUR_PROJECT_REF with verify_jwt = true (the gateway accepts the
// project's ES256 user tokens + publishable key; the function ALSO checks the caller is the owner).
// Redeploy:  npx supabase functions deploy invite-user --project-ref <ref>
// Optional secret:  npx supabase secrets set SITE_URL=https://staff.example.com
import { createClient } from "npm:@supabase/supabase-js@2.117.2";

// administrator (Oct 6 2026): full-time login for attendance + points; never linked to a staff row.
const ROLES = ["owner", "head_instructor", "administrator", "staff"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";

  // 1. Who is calling? (uses the caller's own token, so RLS applies)
  const asCaller = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: { user }, error: userErr } = await asCaller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
  if (userErr || !user) return json({ error: "Not signed in" }, 401);
  // wct_is_owner() is the database's own check: it also says no while 2-step login is enforced
  // (public.wct_security.mfa_enforced) and this session hasn't entered its code (aal2).
  const { data: isOwner, error: roleErr } = await asCaller.rpc("wct_is_owner");
  if (roleErr || isOwner !== true) return json({ error: "Only the owner can invite users (with 2-step login, if it is required)" }, 403);

  // 2. Validate input
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400); }
  const email = String(body.email ?? "").trim().toLowerCase();
  const role = String(body.role ?? "");
  const staff_id = body.staff_id ? String(body.staff_id) : null;
  const display_name = String(body.display_name ?? "").slice(0, 60);
  // Role rules first, the email last (so a dry run with a blank email checks the role without
  // recording or sending anything).
  if (!ROLES.includes(role)) return json({ error: "Invalid role" }, 400);
  if (role === "staff" && !staff_id) return json({ error: "Staff logins must be linked to a staff member" }, 400);
  if (role === "administrator" && staff_id) return json({ error: "Administrators are not tracked staff and can't be linked to a staff member" }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Invalid email" }, 400);

  // 3. Record the invite as the owner (RLS: owner only). A trigger applies it to an existing account.
  const { error: invErr } = await asCaller.from("user_invites")
    .upsert({ email, role, staff_id, display_name }, { onConflict: "email" });
  if (invErr) return json({ error: invErr.message }, 400);

  // 4. Send the invite email (service role, server side only)
  const redirectTo = String(body.redirect_to || Deno.env.get("SITE_URL") || "");
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: redirectTo || undefined, data: { display_name } });
  if (error) {
    if (/already (been )?registered|already exists/i.test(error.message)) return json({ ok: true, email, existing: true, emailed: false });
    return json({ error: error.message }, 400);
  }
  return json({ ok: true, email, emailed: true });
});
