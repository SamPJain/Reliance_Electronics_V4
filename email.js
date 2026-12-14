// Server-only transactional email via Resend HTTPS API (Node 22+).
function configured() {
  return (process.env.EMAIL_PROVIDER || "resend") === "resend" &&
    Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}
function failure(code, status) {
  const error = new Error("Email delivery failed: " + code);
  error.code = code;
  error.status = status;
  return error;
}
async function sendMail({to, subject, text, html, replyTo, attachments = []}) {
  if (!configured()) throw failure("EMAIL_NOT_CONFIGURED", 503);
  const payload = {from: process.env.EMAIL_FROM.trim(), to: Array.isArray(to) ? to : [to],
    subject, text, html};
  if (replyTo) payload.reply_to = replyTo;
  if (attachments.length) payload.attachments = attachments.map(a => ({
    filename: a.filename, content: Buffer.from(a.content).toString("base64")
  }));
  let response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {"Authorization": "Bearer " + process.env.RESEND_API_KEY.trim(),
        "Content-Type": "application/json"},
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15000)
    });
  } catch (error) {
    console.error("[EMAIL] Resend network failure", error.cause?.code || error.name);
    throw failure("RESEND_NETWORK", 502);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.id) {
    // Avoid logging response bodies, recipients, credentials or reset links.
    console.error("[EMAIL] Resend rejected request", response.status,
      typeof data.name === "string" && /^[a-z_]{1,80}$/.test(data.name) ? data.name : "");
    throw failure("RESEND_HTTP_" + response.status, 502);
  }
  console.info("[EMAIL] Resend accepted message", data.id);
  return {id: data.id, messageId: data.id};
}
module.exports = {configured, sendMail};
