// Supabase Edge Function: send-email-reminders  (opt-in staff reminder emails, Oct 6 2026)
//
// Called ONLY by pg_cron (public.wct_email_tick, every 5 min) with the x-wct-cron secret header, and
// only while the MASTER KILL SWITCH (public.wct_email_settings.sending_enabled) is ON. Even if called
// directly, public.wct_email_claim() hands out nothing while the switch is OFF, never more than 25 per
// rolling hour (Gmail limit 30/h), and only to staff who turned reminders on themselves.
//
// Dry run (no SMTP connection at all): POST {"dry_run": true, "ids": [outbox ids]} with the cron
// header. The messages are rendered with nodemailer's stream transport (a stub that only builds the
// MIME text) and returned with the address masked; rows are marked 'dry_run', never 'sent'.
//
// Deploy:  npx supabase functions deploy send-email-reminders --no-verify-jwt --project-ref <ref>
// Secrets: SMTP_PASS (Gmail app password for owner@example.com), CRON_SECRET (same value as the
//          Vault secret wct_email_cron_secret), UNSUB_SECRET (signs the one-click unsubscribe links).
import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import nodemailer from "npm:nodemailer@6.9.16";
import { buildMessage, FROM_ADDR, mask, safeEqual, unsubToken, unsubUrl } from "../_shared/email.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const cronSecret = Deno.env.get("CRON_SECRET") ?? "";
  const unsubSecret = Deno.env.get("UNSUB_SECRET") ?? "";
  if (!cronSecret || !safeEqual(req.headers.get("x-wct-cron") ?? "", cronSecret)) return json({ error: "Not allowed" }, 401);
  if (!unsubSecret) return json({ error: "UNSUB_SECRET not set" }, 500);

  const body = await req.json().catch(() => ({}));
  const dry = body?.dry_run === true;
  const ids = Array.isArray(body?.ids) ? body.ids.map(Number).filter(Number.isFinite) : null;
  if (dry && !ids?.length) return json({ error: "dry_run needs ids" }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: rows, error } = await db.rpc("wct_email_claim", { p_max: 25, p_dry: dry, p_ids: dry ? ids : null });
  if (error) return json({ error: error.message }, 500);
  const list = (rows ?? []) as { id: number; profile_id: string; email: string; kind: string; subject: string; body: string }[];

  const msgs = await Promise.all(list.map(async (r) => ({ r, m: buildMessage(r, unsubUrl(url, r.profile_id, await unsubToken(unsubSecret, r.profile_id))) })));

  if (dry) {
    const stub = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const out = [];
    for (const { r, m } of msgs) {
      const info = await stub.sendMail(m);   // builds the MIME text only; nothing leaves the function
      const raw = String(info.message);
      const head = raw.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, " ");   // unfold long headers
      const lu = (head.match(/^List-Unsubscribe: (.*)$/m) ?? [])[1] ?? "";
      out.push({ id: r.id, kind: r.kind, to: mask(r.email), subject: m.subject, text: m.text,
                 has_list_unsubscribe: /^<https:\/\/\S+\/email-unsubscribe\?u=\S+&t=\S+>$/.test(lu.replace(/ /g, "")),
                 has_one_click: /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m.test(head), from: (head.match(/^From: (.*)$/m) ?? [])[1], mime_bytes: raw.length });
    }
    return json({ dry_run: true, smtp_used: false, count: out.length, messages: out });
  }

  if (!list.length) return json({ sent: 0, note: "nothing claimed (kill switch off, cap reached, or nothing due)" });
  const pass = Deno.env.get("SMTP_PASS") ?? "";
  if (!pass) {
    for (const { r } of msgs) await db.rpc("wct_email_mark", { p_id: r.id, p_ok: false, p_error: "SMTP_PASS not set" });
    return json({ error: "SMTP_PASS not set" }, 500);
  }
  const smtp = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: FROM_ADDR, pass } });
  let sent = 0, failed = 0;
  for (const { r, m } of msgs) {
    try {
      await smtp.sendMail(m);
      await db.rpc("wct_email_mark", { p_id: r.id, p_ok: true });
      sent++;
    } catch (e) {
      await db.rpc("wct_email_mark", { p_id: r.id, p_ok: false, p_error: String((e as Error)?.message ?? e).slice(0, 300) });
      failed++;
    }
  }
  return json({ sent, failed });
});
