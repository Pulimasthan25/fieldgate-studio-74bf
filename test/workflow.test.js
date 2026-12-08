import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { availability, csvFor } from '../src/events.js';
import { fieldTypes, localInstant, readAnswers } from '../src/validation.js';

function browser(base) {
  const cookies = new Map();
  return async (url, body) => {
    const headers = { cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ') };
    if (body && body._csrf !== false) body._csrf = cookies.get('fieldgate_csrf');
    let payload;
    if (body && ['/signup', '/events', '/page'].some(part => url === part || url.endsWith(part))) {
      payload = new FormData();
      Object.entries(body).forEach(([k, v]) => payload.set(k, v));
    } else if (body) {
      payload = new URLSearchParams(Object.entries(body).flatMap(([k, v]) => [v].flat().map(item => [k, item])));
    }
    const response = await fetch(base + url, { headers, method: body ? 'POST' : 'GET', body: payload, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const [k, v] = cookie.split(';')[0].split('=');
      cookies.set(k, v);
    }
    const html = await response.text();
    return { status: response.status, location: response.headers.get('location'), html, headers: response.headers };
  };
}

const signup = email => ({
  email, name: 'Workshop team', phone: '+91 55555 55555', description: 'Community workshops',
  password: 'ExampleTestPass123'
});
const inDays = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('organizer publishes, visitor registers, and only the owner can review or export', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fieldgate-test-'));
  const { app, db } = createApp(config({ directory, smtp: '', secureCookies: false }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const owner = browser(base);
  const stranger = browser(base);
  const guest = browser(base);
  const hacker = await guest('/event/open-print-studio/register', { _csrf: false });
  assert.equal(hacker.status, 403, hacker.html);
  assert.equal((await guest('/dashboard')).location, '/login');

  await owner('/signup');
  assert.equal((await owner('/signup', signup('owner@example.test'))).location, '/dashboard');
  await stranger('/signup');
  assert.equal((await stranger('/signup', signup('other@example.test'))).location, '/dashboard');
  assert.match((await owner('/dashboard')).html, /Event overview/);

  const details = {
    title: 'Open Print Studio', description: 'Try letterpress for the first time.', category: 'Arts & culture',
    event_date: inDays(10), start_time: '10:00', end_time: '13:00', timezone: 'Asia/Kolkata',
    format: 'In person', venue: 'Bengaluru studio', organizer: 'Studio team', contact: 'owner@example.test'
  };
  const created = await owner('/events', details);
  assert.equal(created.status, 303, created.html);
  const event = created.location.replace('/page', '');
  assert.equal((await guest('/event/open-print-studio')).status, 404);
  const preview = await owner(event + '/preview');
  assert.match(preview.html, /Organizer preview/);
  assert.match(preview.html, /<fieldset disabled>/);
  assert.equal((await stranger(event + '/preview')).status, 404);
  assert.equal((await stranger(event + '/action', { action: 'delete' })).status, 404);

  const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLqtAAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' });
  const page = await owner(event + '/page', {
    heading: 'Come print with us', intro: 'A morning of hands-on printing.', highlights: 'Materials included',
    color: '#713d2c', font: 'editorial', layout: 'full',
    sections: JSON.stringify([
      { id: 'schedule', title: 'Schedule', type: 'Event schedule', content: '10 am: Arrive' },
      { id: 'about', title: 'About', type: 'About the event', content: 'A public workshop.' }
    ]), image_schedule: png
  });
  assert.equal(page.status, 303, page.html);
  const editedPreview = await owner(event + '/preview');
  const image = editedPreview.html.match(/src="(\/media\/[^"]+)"/)[1];
  assert.ok(editedPreview.html.indexOf('<h2>Schedule</h2>') < editedPreview.html.indexOf('<h2>About</h2>'));
  assert.equal((await guest(image)).status, 404);
  assert.equal((await owner(image)).status, 200);

  const savedForm = await owner(event + '/form', {
    fields: JSON.stringify([
      { label: 'Phone', type: 'tel', required: true },
      { label: 'Station', type: 'checkbox', required: true, options: 'Letterpress\nRisograph' }
    ])
  });
  assert.equal(savedForm.status, 303, savedForm.html);
  const fields = JSON.parse(db.prepare('SELECT fields FROM events WHERE slug = ?').get('open-print-studio').fields);
  const phone = fields.find(field => field.type === 'tel').id;
  const station = fields.find(field => field.type === 'checkbox').id;
  const general = db.prepare('SELECT id FROM tickets WHERE event_id = ?').get(event.split('/').at(-1)).id;
  const ticketSettings = await owner(event + '/tickets', {
    capacity: '2', registration_start: inDays(-1) + 'T00:00', registration_end: inDays(5) + 'T00:00',
    tickets: JSON.stringify([{ id: general, name: 'General', quantity: 2 }, { name: 'Student', quantity: 2 }])
  });
  assert.equal(ticketSettings.status, 303, ticketSettings.html);

  assert.equal((await owner(event + '/action', { action: 'publish' })).status, 303);
  const publicPage = await guest('/event/open-print-studio');
  assert.equal(publicPage.status, 200, publicPage.html);
  assert.match(publicPage.html, /Come print with us/);
  assert.match(publicPage.html, /2 seats available/);
  assert.equal((await guest(image)).status, 200);
  const guestData = { ticket: String(general), name: 'Jaya Example', email: 'guest@example.test',
    [phone]: '+91 91827 36455', [station]: ['Letterpress', 'Risograph'] };
  const bad = await guest('/event/open-print-studio/register', { ...guestData, email: 'wrong', [phone]: 'abc' });
  assert.equal(bad.status, 422, bad.html);
  assert.match(bad.html, /Enter a valid phone number/);

  const confirmed = await guest('/event/open-print-studio/register', { ...guestData });
  assert.equal(confirmed.status, 303, confirmed.html);
  assert.match((await guest(confirmed.location)).html, /Your seat for/);
  const reference = confirmed.location.split('/').at(-1).split('?')[0];
  assert.match(await readFile(join(directory, 'outbox', reference + '.eml'), 'utf8'), /guest@example\.test/);
  const duplicate = await guest('/event/open-print-studio/register', { ...guestData });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.html, /already has a registration/);
  const lastSeat = await Promise.all([
    guest('/event/open-print-studio/register', { ...guestData, email: 'last@example.test' }),
    guest('/event/open-print-studio/register', { ...guestData, email: 'wait@example.test' })
  ]);
  assert.deepEqual(lastSeat.map(response => response.status).sort(), [303, 409]);
  assert.match((await guest('/event/open-print-studio')).html, /All tickets have been reserved/);

  const participants = await owner(event + '/participants?q=9182736455');
  assert.match(participants.html, /Jaya Example/);
  assert.equal((await stranger(event + '/participants')).status, 404);
  assert.equal((await stranger(event + '/participants.csv')).status, 404);
  assert.equal((await stranger(event + '/participants/' + reference)).status, 404);
  assert.match((await owner(event + '/participants/' + reference)).html, /Letterpress, Risograph/);
  const csv = await owner(event + '/participants.csv?q=guest%40example.test');
  assert.match(csv.headers.get('content-disposition'), /open-print-studio-participants\.csv/);
  assert.match(csv.html, /Letterpress \| Risograph/);
  assert.doesNotMatch(csv.html, /last@example|wait@example/);

  const reduction = await owner(event + '/tickets', {
    capacity: '1', tickets: JSON.stringify([{ id: general, name: 'General', quantity: 1 }])
  });
  assert.equal(reduction.status, 400);
  assert.match(reduction.html, /capacity cannot be lower/);
  assert.equal((await owner(event + '/action', { action: 'close' })).status, 303);
  assert.match((await guest('/event/open-print-studio')).html, /organizer has closed/);
  assert.equal((await owner(event + '/action', { action: 'unpublish' })).status, 303);
  assert.equal((await guest('/event/open-print-studio')).status, 404);
  assert.equal((await guest(image)).status, 404);
  await owner(event + '/action', { action: 'publish' });
  await owner(event + '/action', { action: 'cancel' });
  assert.match((await guest('/event/open-print-studio')).html, /has been cancelled/);
  assert.equal((await owner(event + '/action', { action: 'delete' })).status, 303);
  assert.equal((await owner(event + '/participants')).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM registrations').get().count, 0);
  await owner('/logout', {});
  assert.equal((await owner('/dashboard')).location, '/login');
});

test('field validation covers every supported input type', () => {
  const examples = { text: 'A', textarea: 'Long answer', email: 'p@example.test', tel: '+91 9876543210', number: '0',
    select: 'A', radio: 'A', checkbox: ['A', 'B'], date: '2030-02-28' };
  const fields = Object.keys(fieldTypes).map(type => ({ id: type, label: type, type, required: true, options: ['A', 'B'] }));
  assert.deepEqual(readAnswers(fields, examples).problems, {});
  const bad = readAnswers(fields, { ...examples, checkbox: ['C'], date: '2030-02-31', number: '0x10', select: 'C', radio: '', text: ['A', 'B'] });
  assert.deepEqual(Object.keys(bad.problems).sort(), ['checkbox', 'date', 'number', 'radio', 'select', 'text']);
});

test('date conversion respects UTC offsets and rejects skipped local times', () => {
  assert.equal(localInstant('2030-02-28T10:00', 'Asia/Kolkata'), '2030-02-28T04:30:00.000Z');
  assert.throws(() => localInstant('2027-03-14T02:30', 'America/New_York'), /does not exist/);
});

test('registration distinguishes its opening window, ticket limits and default close', () => {
  const event = {
    state: 'published', closed: 0, capacity: 15, event_date: '2030-01-01',
    start_time: '12:00', timezone: 'Asia/Kolkata', registration_start: '2030-01-01T05:00:00.000Z'
  };
  const tickets = [{ sold: 4, remaining: 0 }, { sold: 5, remaining: 10 }];
  assert.equal(availability(event, tickets, '2030-01-01T04:59:00.000Z').message, 'Registration has not opened yet.');
  assert.deepEqual(availability(event, tickets, '2030-01-01T05:00:00.000Z'), { total: 9, remaining: 6, message: '' });
  assert.equal(availability(event, tickets, '2030-01-01T06:30:00.000Z').message, 'The registration window has ended.');
});

test('CSV escapes quoted text and neutralizes formula cells', () => {
  const csv = csvFor([{
    reference: 'FG-TEST', name: '"Jane", Example', email: 'jane@example.test', phone: '', ticket_name: 'General',
    created_at: '2030-01-01T12:00:00.000Z', answers: [{ id: 'custom', label: 'Answer', value: '=1+1' }]
  }]);
  assert.match(csv, /"""Jane"", Example"/);
  assert.ok(csv.includes("\"'=1+1\""));
});
