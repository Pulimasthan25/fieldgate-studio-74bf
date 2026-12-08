import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

export function confirmationMailer(settings) {
  const endpoint = settings.smtp ? new URL(settings.smtp) : null;
  if (endpoint && !['smtp:', 'smtps:'].includes(endpoint.protocol)) {
    throw new Error('SMTP_URL must use smtp:// or smtps://.');
  }
  const tls = endpoint?.protocol === 'smtps:';
  const transport = nodemailer.createTransport(endpoint ? {
    host: endpoint.hostname,
    port: Number(endpoint.port || (tls ? 465 : 587)),
    secure: tls,
    auth: endpoint.username ? { user: decodeURIComponent(endpoint.username), pass: decodeURIComponent(endpoint.password) } : undefined,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 7000
  } : { streamTransport: true, buffer: true });

  return async ({ event, name, ticket, email, reference }) => {
    const info = await transport.sendMail({
      from: settings.from,
      to: { address: email, name },
      subject: 'Registration confirmed: ' + event.title,
      text: [
        'Hi ' + name + ',', '', 'Your registration is confirmed.', '',
        'Event: ' + event.title, 'Ticket: ' + ticket, 'Reference: ' + reference,
        'When: ' + event.event_date + ' at ' + event.start_time + ' (' + event.timezone + ')',
        'Where: ' + event.venue, '', 'Questions? Contact ' + event.contact + '.'
      ].join('\n')
    });
    if (!settings.smtp) {
      const outbox = join(settings.directory, 'outbox');
      await mkdir(outbox, { recursive: true });
      await writeFile(join(outbox, reference + '.eml'), info.message, { flag: 'wx' });
      return 'sandbox';
    }
    return 'sent';
  };
}
