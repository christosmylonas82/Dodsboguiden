import { getPrimaryClientOrigin } from './clientOrigin.js';

// Transactional email goes through Brevo's HTTP API. Configuration is read on
// every send (not at import) so tests can stub the environment per case.
//
// Logging rule: these mails carry verification/reset links (bearer tokens) and
// personal addresses, so nothing here may log a recipient, a link, a subject or
// a body — only the outcome, the HTTP status and Brevo's error code.
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const SEND_TIMEOUT_MS = 10_000;
// Must be a sender verified in Brevo (Senders, Domains), or Brevo rejects the mail.
const DEFAULT_FROM_EMAIL = 'noreply@dodsboguiden.nu';
const DEFAULT_FROM_NAME = 'DödsboGuiden';

if (!process.env.BREVO_API_KEY?.trim()) {
  console.warn('[email] BREVO_API_KEY is not set: emails will NOT be sent (fine for local development).');
} else if (!process.env.BREVO_API_KEY.trim().startsWith('xkeysib-')) {
  // Still attempt to send — Brevo's 401 is a clearer signal than silently
  // not sending — but point at the likely cause (an SMTP key, or quotes pasted in).
  console.warn('[email] BREVO_API_KEY does not start with "xkeysib-": check that it is an API key, not an SMTP key.');
}

const CONTACT_EMAIL = process.env.CONTACT_EMAIL ?? 'info@dodsboguiden.se';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const UNSUBSCRIBE_NOTE =
  'Detta är ett transaktionsmejl kopplat till ditt konto på DödsboGuiden. Du kan när som helst radera ditt konto under Inställningar för att sluta ta emot mejl.';

const BRAND_COLOR = '#0a4062';
const LOGO_URL = `${getPrimaryClientOrigin()}/logo.png`;

/** Wraps a template's inner HTML in a consistent, email-client-safe layout (table-based, inline styles only). */
function emailLayout(title: string, bodyHtml: string): string {
  return (
    `<!doctype html>` +
    `<html lang="sv"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />` +
    `<title>${escapeHtml(title)}</title></head>` +
    `<body style="margin:0;padding:0;background-color:#f6f5f4;font-family:Arial,Helvetica,sans-serif;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f6f5f4;padding:32px 16px;">` +
    `<tr><td align="center">` +
    `<table role="presentation" width="100%" style="max-width:480px;background-color:#ffffff;border-radius:12px;overflow:hidden;">` +
    `<tr><td style="background-color:#ffffff;padding:24px 32px;text-align:center;border-bottom:3px solid ${BRAND_COLOR};">` +
    `<img src="${LOGO_URL}" alt="DödsboGuiden" height="36" style="height:36px;width:auto;border:0;display:inline-block;" />` +
    `</td></tr>` +
    `<tr><td style="padding:32px;color:#37352f;font-size:15px;line-height:1.6;">${bodyHtml}</td></tr>` +
    `</table></td></tr></table></body></html>`
  );
}

/**
 * Sends one transactional email. Resolves true when Brevo accepted it, false
 * when it didn't; never throws. Without BREVO_API_KEY (local development)
 * nothing is sent, a content-free line is logged and true is returned so
 * flows like registration keep working.
 */
export async function send(to: string, subject: string, html: string, text: string, replyTo?: string): Promise<boolean> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) {
    console.log('[email stub] BREVO_API_KEY not set; an email was not sent.');
    return true;
  }

  const payload = {
    sender: {
      email: process.env.EMAIL_FROM_ADDRESS?.trim() || DEFAULT_FROM_EMAIL,
      name: process.env.EMAIL_FROM_NAME?.trim() || DEFAULT_FROM_NAME,
    },
    to: [{ email: to }],
    ...(replyTo ? { replyTo: { email: replyTo } } : {}),
    subject,
    htmlContent: html,
    textContent: text,
  };

  try {
    const res = await fetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.ok) return true;

    // Only Brevo's machine-readable code: its free-text message can echo the
    // recipient address back.
    let code = 'unknown';
    try {
      const body = (await res.json()) as { code?: unknown };
      if (typeof body.code === 'string') code = body.code;
    } catch {
      // Non-JSON error body; the status alone will have to do.
    }
    console.error(`[email] Brevo rejected the email: HTTP ${res.status} (${code})`);
    return false;
  } catch (err) {
    const reason = err instanceof Error ? err.name : 'unknown error';
    console.error(`[email] Could not reach Brevo: ${reason}`);
    return false;
  }
}

export async function sendPasswordResetEmail(email: string, resetLink: string): Promise<boolean> {
  const safeLink = escapeHtml(resetLink);
  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Återställ ditt lösenord</h1>` +
    `<p style="margin:0 0 24px;">Klicka på knappen nedan för att återställa ditt lösenord. Länken är giltig i 24 timmar.</p>` +
    `<p style="margin:0 0 24px;text-align:center;">` +
    `<a href="${safeLink}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;font-size:15px;">Återställ lösenord</a>` +
    `</p>` +
    `<p style="margin:0 0 24px;font-size:13px;color:#787671;">Om knappen inte fungerar kan du kopiera och klistra in denna länk i din webbläsare:<br />` +
    `<a href="${safeLink}" style="color:${BRAND_COLOR};word-break:break-all;">${safeLink}</a></p>` +
    `<p style="margin:0 0 16px;">Om du inte begärde detta kan du bortse från mejlet.</p>` +
    `<hr style="border:none;border-top:1px solid #e5e3df;margin:24px 0;" />` +
    `<p style="margin:0;font-size:12px;color:#787671;">${UNSUBSCRIBE_NOTE}</p>`;

  return send(
    email,
    'Återställ ditt lösenord - DödsboGuiden',
    emailLayout('Återställ ditt lösenord', body),
    `Klicka på länken för att återställa ditt lösenord (giltig i 24 timmar):\n${resetLink}\n\n` +
      `Om du inte begärde detta kan du bortse från mejlet.\n\n${UNSUBSCRIBE_NOTE}`,
  );
}

export async function sendDeadlineReminderEmail(
  email: string,
  deceasedName: string,
  daysRemaining: number,
): Promise<boolean> {
  const safeName = escapeHtml(deceasedName);
  const loginLink = getPrimaryClientOrigin();
  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Påminnelse: ${daysRemaining} dagar kvar</h1>` +
    `<p style="margin:0 0 24px;">Dödsboet "${safeName}" har <strong>${daysRemaining} dagar</strong> kvar innan bouppteckningen ska ha kommit in till Skatteverket.</p>` +
    `<p style="margin:0 0 24px;text-align:center;">` +
    `<a href="${loginLink}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;font-size:15px;">Öppna DödsboGuiden</a>` +
    `</p>` +
    `<hr style="border:none;border-top:1px solid #e5e3df;margin:24px 0;" />` +
    `<p style="margin:0;font-size:12px;color:#787671;">${UNSUBSCRIBE_NOTE}</p>`;

  return send(
    email,
    `Påminnelse: ${daysRemaining} dagar kvar till bouppteckningen`,
    emailLayout(`Påminnelse: ${daysRemaining} dagar kvar`, body),
    `Dödsboet "${deceasedName}" har ${daysRemaining} dagar kvar innan bouppteckningen ska ha kommit in till Skatteverket.\n\n${UNSUBSCRIBE_NOTE}`,
  );
}

export async function sendVerificationEmail(email: string, name: string, verifyLink: string): Promise<boolean> {
  const safeName = escapeHtml(name);
  const safeLink = escapeHtml(verifyLink);

  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Bekräfta din e-postadress</h1>` +
    `<p style="margin:0 0 16px;">Hej ${safeName},</p>` +
    `<p style="margin:0 0 24px;">Tack för att du skapat ett konto på DödsboGuiden. Klicka på knappen nedan för att verifiera din e-postadress. Länken är giltig i 24 timmar.</p>` +
    `<p style="margin:0 0 24px;text-align:center;">` +
    `<a href="${safeLink}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;font-size:15px;">Verifiera min e-post</a>` +
    `</p>` +
    `<p style="margin:0 0 24px;font-size:13px;color:#787671;">Om knappen inte fungerar kan du kopiera och klistra in denna länk i din webbläsare:<br />` +
    `<a href="${safeLink}" style="color:${BRAND_COLOR};word-break:break-all;">${safeLink}</a></p>` +
    `<p style="margin:0 0 16px;">Om du inte skapade det här kontot kan du bortse från mejlet.</p>` +
    `<hr style="border:none;border-top:1px solid #e5e3df;margin:24px 0;" />` +
    `<p style="margin:0;font-size:12px;color:#787671;">${UNSUBSCRIBE_NOTE}</p>`;

  return send(
    email,
    'Bekräfta din e-postadress – DödsboGuiden',
    emailLayout('Bekräfta din e-postadress', body),
    `Hej ${name},\n\nTack för att du skapat ett konto på DödsboGuiden. Klicka på länken nedan för att verifiera din e-postadress (giltig i 24 timmar):\n${verifyLink}\n\n` +
      `Om du inte skapade det här kontot kan du bortse från mejlet.\n\n${UNSUBSCRIBE_NOTE}`,
  );
}

export async function sendWelcomeEmail(email: string, name: string): Promise<boolean> {
  const safeName = escapeHtml(name);
  const loginLink = getPrimaryClientOrigin();

  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Välkommen till DödsboGuiden</h1>` +
    `<p style="margin:0 0 16px;">Hej ${safeName},</p>` +
    `<p style="margin:0 0 16px;">Din e-postadress är nu verifierad och ditt konto är klart att användas.</p>` +
    `<p style="margin:0 0 8px;">I DödsboGuiden kan du:</p>` +
    `<ul style="margin:0 0 24px;padding-left:20px;">` +
    `<li style="margin-bottom:4px;">Följa en checklista genom hela dödsboprocessen, uppdelad i tydliga faser</li>` +
    `<li style="margin-bottom:4px;">Bjuda in familjemedlemmar för att samarbeta</li>` +
    `<li style="margin-bottom:4px;">Hålla koll på inventarielista, dokument och ekonomi på ett ställe</li>` +
    `<li>Få vägledning inför bouppteckningen</li>` +
    `</ul>` +
    `<p style="margin:0 0 24px;text-align:center;">` +
    `<a href="${loginLink}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;font-size:15px;">Logga in</a>` +
    `</p>` +
    `<hr style="border:none;border-top:1px solid #e5e3df;margin:24px 0;" />` +
    `<p style="margin:0;font-size:12px;color:#787671;">${UNSUBSCRIBE_NOTE}</p>`;

  return send(
    email,
    'Välkommen till DödsboGuiden',
    emailLayout('Välkommen till DödsboGuiden', body),
    `Hej ${name},\n\nDin e-postadress är nu verifierad och ditt konto är klart att användas.\n\n` +
      `I DödsboGuiden kan du:\n` +
      `- Följa en checklista genom hela dödsboprocessen, uppdelad i tydliga faser\n` +
      `- Bjuda in familjemedlemmar för att samarbeta\n` +
      `- Hålla koll på inventarielista, dokument och ekonomi på ett ställe\n` +
      `- Få vägledning inför bouppteckningen\n\n` +
      `Logga in på ${loginLink} för att komma igång.\n\n${UNSUBSCRIBE_NOTE}`,
  );
}

export async function sendContactEmail(name: string, fromAddress: string, message: string): Promise<boolean> {
  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Nytt meddelande från kontaktformuläret</h1>` +
    `<p style="margin:0 0 8px;"><strong>Namn:</strong> ${escapeHtml(name)}</p>` +
    `<p style="margin:0 0 16px;"><strong>E-post:</strong> ${escapeHtml(fromAddress)}</p>` +
    `<p style="margin:0 0 8px;"><strong>Meddelande:</strong></p>` +
    `<p style="margin:0;">${escapeHtml(message).replace(/\n/g, '<br>')}</p>`;

  return send(
    CONTACT_EMAIL,
    `Kontaktformulär: meddelande från ${name}`,
    emailLayout('Nytt meddelande från kontaktformuläret', body),
    `Namn: ${name}\nE-post: ${fromAddress}\n\nMeddelande:\n${message}`,
    fromAddress,
  );
}

export async function sendProblemReportEmail(
  name: string,
  fromAddress: string,
  message: string,
  pageUrl?: string,
): Promise<boolean> {
  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Ny problemrapport</h1>` +
    `<p style="margin:0 0 8px;"><strong>Namn:</strong> ${escapeHtml(name)}</p>` +
    `<p style="margin:0 0 8px;"><strong>E-post:</strong> ${escapeHtml(fromAddress)}</p>` +
    (pageUrl ? `<p style="margin:0 0 16px;"><strong>Sida:</strong> ${escapeHtml(pageUrl)}</p>` : '<div style="margin-bottom:16px;"></div>') +
    `<p style="margin:0 0 8px;"><strong>Beskrivning:</strong></p>` +
    `<p style="margin:0;">${escapeHtml(message).replace(/\n/g, '<br>')}</p>`;

  return send(
    CONTACT_EMAIL,
    `Problemrapport från ${name}`,
    emailLayout('Ny problemrapport', body),
    `Namn: ${name}\nE-post: ${fromAddress}\n${pageUrl ? `Sida: ${pageUrl}\n` : ''}\nBeskrivning:\n${message}`,
    fromAddress,
  );
}

export async function sendInvitationEmail(
  email: string,
  inviterName: string,
  deceasedName: string,
): Promise<boolean> {
  const safeInviter = escapeHtml(inviterName);
  const safeDeceased = escapeHtml(deceasedName);
  const registerLink = `${getPrimaryClientOrigin()}/register?email=${encodeURIComponent(email)}`;

  const body =
    `<h1 style="margin:0 0 16px;font-size:20px;color:${BRAND_COLOR};">Du har blivit inbjuden</h1>` +
    `<p style="margin:0 0 16px;">${safeInviter} har bjudit in dig att samarbeta kring dödsboet "${safeDeceased}" på DödsboGuiden.</p>` +
    `<p style="margin:0 0 24px;">Skapa ett kostnadsfritt konto med den här e-postadressen för att se inbjudan och komma igång.</p>` +
    `<p style="margin:0 0 24px;text-align:center;">` +
    `<a href="${registerLink}" style="display:inline-block;background-color:${BRAND_COLOR};color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;font-size:15px;">Skapa konto</a>` +
    `</p>` +
    `<p style="margin:0 0 24px;font-size:13px;color:#787671;">Om knappen inte fungerar kan du kopiera och klistra in denna länk i din webbläsare:<br />` +
    `<a href="${registerLink}" style="color:${BRAND_COLOR};word-break:break-all;">${registerLink}</a></p>` +
    `<hr style="border:none;border-top:1px solid #e5e3df;margin:24px 0;" />` +
    `<p style="margin:0;font-size:12px;color:#787671;">${UNSUBSCRIBE_NOTE}</p>`;

  return send(
    email,
    `${inviterName} har bjudit in dig till DödsboGuiden`,
    emailLayout('Du har blivit inbjuden', body),
    `${inviterName} har bjudit in dig att samarbeta kring dödsboet "${deceasedName}" på DödsboGuiden.\n\n` +
      `Skapa ett kostnadsfritt konto med den här e-postadressen för att se inbjudan och komma igång:\n${registerLink}\n\n${UNSUBSCRIBE_NOTE}`,
  );
}
