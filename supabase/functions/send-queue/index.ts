// Connections 4 Change: mail sender.
//
// Wakes every two minutes (see supabase/live/schedule.sql), takes a few queued emails from the
// database, sends them through the C4C Google Workspace mailbox, and reports each result.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets):
//   SMTP_USER   the mailbox address: info@counselorsforchange.org
//   SMTP_PASS   a Google "app password" for that mailbox
// Until both are set the function does nothing and the queue simply waits.
//
// The caller must send the sender's shared secret in the x-c4c-sender header. This function
// never stores it: it is passed straight to the database, the only place that knows the right
// value (table private_settings). That is why JWT verification is off for this function.
//
// The email templates are imported from this repository on GitHub, pinned to one commit, so
// there is exactly one copy (supabase/functions/_shared/emails.js). After changing a template:
// push, put the new commit id in the address below, and redeploy this function.
import nodemailer from "npm:nodemailer@6.9.16";
import { renderEmail } from "https://raw.githubusercontent.com/AidanJMeyers/c4c-connecting-portal/9c32f52b01f0b10145090b7dfeb5f7f6e4642cc6/supabase/functions/_shared/emails.js";

const SITE = Deno.env.get("PORTAL_URL") ?? "https://connections.counselorsforchange.org/";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "https://znzmqrrocikuxoesvaxc.supabase.co";
const PUBLIC_KEY = Deno.env.get("PORTAL_PUBLISHABLE_KEY") ?? "sb_publishable_GpF2BZyp_EtuSt63AEV7Nw_ufvj18w5";   // public by design
const FROM_NAME = "Connections 4 Change";
const BATCH = 10;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function rpc(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: PUBLIC_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${name} ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

Deno.serve(async (req: Request) => {
  const secret = req.headers.get("x-c4c-sender") ?? "";
  if (secret.length < 32) return json({ error: "Not allowed" }, 401);
  let body: { verify?: boolean } = {};
  try { body = await req.json(); } catch { /* an empty body is fine */ }

  try {
    const user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS");
    if (!user || !pass) {
      await rpc("claim_queued_emails", { p_secret: secret, p_limit: 0 });      // proves the caller knows the secret
      return json({ configured: false, note: "SMTP_USER and SMTP_PASS are not set yet, so nothing was sent." });
    }
    const transport = nodemailer.createTransport({
      host: Deno.env.get("SMTP_HOST") ?? "smtp.gmail.com", port: 465, secure: true,       // ports 25 and 587 are blocked here
      auth: { user, pass: pass.replace(/\s+/g, "") },
    });
    if (body.verify) {
      await rpc("claim_queued_emails", { p_secret: secret, p_limit: 0 });
      try { await transport.verify(); return json({ configured: true, mailbox: "ok" }); }
      catch (e) { return json({ configured: true, mailbox: "refused", detail: String((e as Error)?.message ?? e).slice(0, 300) }); }
    }

    const batch: Array<{ id: number; template: string; payload: Record<string, unknown>; to_emails: string[]; cc_emails: string[] }> =
      await rpc("claim_queued_emails", { p_secret: secret, p_limit: BATCH });
    let sent = 0, failed = 0;
    for (const m of batch) {
      try {
        const { subject, html, text } = renderEmail(m.template, m.payload, { siteUrl: SITE });
        const token = m.payload?.unsubscribe_token;
        const info = await transport.sendMail({
          from: { name: FROM_NAME, address: user }, replyTo: user, to: m.to_emails, cc: m.cc_emails, subject, html, text,
          headers: token ? { "List-Unsubscribe": `<${SITE}#unsubscribe=${token}>` } : undefined,
        });
        await rpc("finish_email", { p_secret: secret, p_id: m.id, p_sent: true, p_detail: info.messageId ?? null });
        sent++;
      } catch (e) {
        failed++;
        await rpc("finish_email", { p_secret: secret, p_id: m.id, p_sent: false, p_detail: String((e as Error)?.message ?? e) })
          .catch(err => console.error("could not record a failure", err));
      }
    }
    transport.close();
    return json({ configured: true, claimed: batch.length, sent, failed });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return json({ error: /Not allowed/.test(msg) ? "Not allowed" : msg.slice(0, 300) }, /Not allowed/.test(msg) ? 401 : 500);
  }
});
