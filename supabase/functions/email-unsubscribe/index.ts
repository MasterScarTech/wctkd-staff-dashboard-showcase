// Supabase Edge Function: email-unsubscribe  (one-click "stop reminder emails", Oct 6 2026)
//
// GET or POST (RFC 8058 one-click) ?u=<profile id>&t=<HMAC token>. A valid signed token turns
// email reminders OFF for that login. It can only ever turn them off, never on. Plain-text reply
// (Supabase rewrites HTML on function domains).
// Deploy:  npx supabase functions deploy email-unsubscribe --no-verify-jwt --project-ref <ref>
import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import { safeEqual, unsubToken, UUID } from "../_shared/email.ts";

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "POST") return text("Not allowed", 405);
  const q = new URL(req.url).searchParams;
  const u = q.get("u") ?? "", t = q.get("t") ?? "";
  const secret = Deno.env.get("UNSUB_SECRET") ?? "";
  if (!secret || !UUID.test(u) || !t || !safeEqual(t, await unsubToken(secret, u))) {
    return text("This unsubscribe link is not valid. You can turn reminder emails off on your Profile page in World Class Staff.", 400);
  }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { error } = await db.from("profiles").update({ email_reminders: false }).eq("id", u);
  if (error) return text("Sorry, that didn't work. Please turn reminder emails off on your Profile page in World Class Staff.", 500);
  return text("You're unsubscribed. World Class Staff will not send you any more reminder emails.\n\nYou can turn them back on any time on your Profile page in the app.");
});
