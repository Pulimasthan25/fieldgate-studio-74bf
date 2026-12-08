import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

export function confirmationMailer(settings) {
  const transport = settings.smtp ? nodemailer.createTransport(settings.smtp, {
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 7000
  }) : nodemailer.createTransport({ streamTransport: true, buffer: true });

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
