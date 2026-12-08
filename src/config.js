import { resolve } from 'node:path';

export function config(overrides = {}) {
  return {
    port: Number(process.env.PORT || 3000),
    host: process.env.HOST || '127.0.0.1',
    directory: resolve(process.env.DATA_DIR || 'data'),
    secureCookies: process.env.COOKIE_SECURE === 'true',
    smtp: process.env.SMTP_URL || '',
    from: process.env.MAIL_FROM || 'Fieldgate <tickets@example.test>',
    ...overrides
  };
}
