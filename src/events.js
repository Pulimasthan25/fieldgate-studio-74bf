import { randomBytes } from 'node:crypto';
import { transaction } from './db.js';
import {
  fieldDefaults, integer, items, landingDefaults, localInstant, Problem, readAnswers, validDate, value, wallTime
} from './validation.js';

function hydrate(row) {
  return row && { ...row, landing: JSON.parse(row.landing), fields: JSON.parse(row.fields) };
}

export function ownedEvent(db, id, organizationId) {
  const event = hydrate(db.prepare('SELECT * FROM events WHERE id = ? AND organization_id = ?').get(id, organizationId));
  if (!event) throw new Problem('That event could not be found.', 404);
  return event;
}

export function publicEvent(db, slug) {
  const event = hydrate(db.prepare(`SELECT * FROM events WHERE slug = ? AND state IN ('published', 'cancelled')`).get(slug));
  if (!event) throw new Problem('This event page is unavailable.', 404);
  return event;
}

export function createEvent(db, organizationId, details, media = {}) {
  const base = details.title.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 65).replace(/-$/, '') || 'event';
  const landing = {
    ...landingDefaults,
    sections: [{ id: 'about', type: 'About the event', title: 'About the event', content: details.description, image: '' }]
  };

  const insert = db.prepare(`
    INSERT INTO events (
      organization_id, slug, title, description, category, event_date, start_time, end_time, timezone,
      format, venue, organizer, contact, banner, logo, landing, fields, created_at
    ) VALUES (
      @organizationId, @slug, @title, @description, @category, @event_date, @start_time, @end_time, @timezone,
      @format, @venue, @organizer, @contact, @banner, @logo, @landing, @fields, @createdAt
    )
  `);
  return transaction(db, () => {
    let slug = base;
    const exists = db.prepare('SELECT 1 FROM events WHERE slug = ?');
    while (exists.get(slug)) slug = base + '-' + randomBytes(3).toString('hex');
    const id = Number(insert.run({
      organizationId, slug, ...details, banner: media.banner || '', logo: media.logo || '',
      landing: JSON.stringify(landing), fields: JSON.stringify(fieldDefaults), createdAt: new Date().toISOString()
    }).lastInsertRowid);
    db.prepare('INSERT INTO tickets (event_id, name, quantity) VALUES (?, ?, ?)').run(id, 'General admission', 100);
    return id;
  });
}

export function updateDetails(db, event, details, media) {
  const start = event.registration_start && localInstant(wallTime(event.registration_start, event.timezone), details.timezone);
  const end = event.registration_end && localInstant(wallTime(event.registration_end, event.timezone), details.timezone);
  checkRegistrationWindow(details, start, end);
  db.prepare(`
    UPDATE events SET title=@title, description=@description, category=@category, event_date=@event_date,
      start_time=@start_time, end_time=@end_time, timezone=@timezone, format=@format, venue=@venue,
      organizer=@organizer, contact=@contact, banner=@banner, logo=@logo,
      registration_start=@start, registration_end=@end
    WHERE id=@id
  `).run({ ...details, ...media, start, end, id: event.id });
}

export function ticketCounts(db, eventId) {
  return db.prepare(`
    SELECT t.id, t.name, t.quantity, COUNT(r.reference) AS sold, t.quantity - COUNT(r.reference) AS remaining
    FROM tickets t LEFT JOIN registrations r ON r.ticket_id = t.id
    WHERE t.event_id = ? GROUP BY t.id ORDER BY t.id
  `).all(eventId);
}

export function availability(event, tickets, now = new Date().toISOString()) {
  const total = tickets.reduce((sum, ticket) => sum + ticket.sold, 0);
  const remaining = Math.max(0, Math.min(event.capacity - total, tickets.reduce((sum, ticket) => sum + ticket.remaining, 0)));
  const opens = event.registration_start;
  const ends = event.registration_end || localInstant(event.event_date + 'T' + event.start_time, event.timezone);
  let message = '';
  if (event.state === 'cancelled') message = 'This event has been cancelled.';
  else if (event.state !== 'published') message = 'Publish this event to accept registrations.';
  else if (event.closed) message = 'The organizer has closed registrations.';
  else if (opens && now < opens) message = 'Registration has not opened yet.';
  else if (ends && now >= ends) message = 'The registration window has ended.';
  else if (!remaining) message = 'All tickets have been reserved.';
  return { total, remaining, message };
}

function checkRegistrationWindow(event, start, end) {
  const deadline = end || localInstant(event.event_date + 'T' + event.start_time, event.timezone);
  if (start && deadline <= start) throw new Problem('Registration must open before it closes.');
}

export function updateTickets(db, event, body) {
  const capacity = integer(body.capacity, 'Event capacity', 1);
  const start = body.registration_start ? localInstant(body.registration_start, event.timezone) : null;
  const end = body.registration_end ? localInstant(body.registration_end, event.timezone) : null;
  checkRegistrationWindow(event, start, end);
  const incoming = items(body.tickets, 20, 'An event');
  if (!incoming.length) throw new Problem('Add at least one ticket category.');

  transaction(db, () => {
    const current = ticketCounts(db, event.id);
    const byId = new Map(current.map(ticket => [ticket.id, ticket]));
    const usedIds = new Set();
    const usedNames = new Set();
    const update = db.prepare('UPDATE tickets SET name = ?, quantity = ? WHERE id = ?');
    const insert = db.prepare('INSERT INTO tickets (event_id, name, quantity) VALUES (?, ?, ?)');
    if (capacity < current.reduce((sum, ticket) => sum + ticket.sold, 0)) {
      throw new Problem('Event capacity cannot be lower than the number of registrations.');
    }

    for (const entry of incoming) {
      const name = value(entry.name, 'Ticket name', 80);
      const quantity = integer(entry.quantity, 'Ticket quantity', 1);
      if (usedNames.has(name.toLowerCase())) throw new Problem('Choose a different name for each ticket category.');
      usedNames.add(name.toLowerCase());
      if (!entry.id) {
        insert.run(event.id, name, quantity);
        continue;
      }
      const previous = byId.get(Number(entry.id));
      if (!previous || usedIds.has(previous.id)) throw new Problem('One of the ticket categories is invalid.');
      if (quantity < previous.sold) throw new Problem(name + ' already has ' + previous.sold + ' registrations.');
      usedIds.add(previous.id);
      update.run(name, quantity, previous.id);
    }

    for (const previous of current) {
      if (usedIds.has(previous.id)) continue;
      if (previous.sold) throw new Problem('Keep ticket categories that already have registrations.');
      db.prepare('DELETE FROM tickets WHERE id = ?').run(previous.id);
    }
    db.prepare('UPDATE events SET capacity=?, registration_start=?, registration_end=? WHERE id=?')
      .run(capacity, start, end, event.id);
  });
}

export function register(db, slug, body) {
  return transaction(db, () => {
    const event = publicEvent(db, slug);
    const tickets = ticketCounts(db, event.id);
    const status = availability(event, tickets);
    if (status.message) throw new Problem(status.message, 409);
    const selected = tickets.find(ticket => String(ticket.id) === body.ticket);
    if (!selected || selected.remaining < 1) throw new Problem('Choose a ticket category with seats available.', 409);

    const { answers, problems } = readAnswers(event.fields, body);
    if (Object.keys(problems).length) return { problems };
    const name = answers.find(answer => answer.id === 'name').value;
    const email = answers.find(answer => answer.id === 'email').value.toLowerCase();
    const phones = new Set(event.fields.filter(field => field.type === 'tel').map(field => field.id));
    const phone = answers.find(answer => phones.has(answer.id) && answer.value)?.value || '';
    if (db.prepare('SELECT 1 FROM registrations WHERE event_id = ? AND email = ?').get(event.id, email)) {
      throw new Problem('This email address already has a registration for the event.', 409);
    }

    const reference = 'FG-' + randomBytes(12).toString('hex').toUpperCase();
    db.prepare(`
      INSERT INTO registrations (reference, event_id, ticket_id, ticket_name, name, email, phone, answers, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(reference, event.id, selected.id, selected.name, name, email, phone, JSON.stringify(answers), new Date().toISOString());
    return { reference, event, name, email, ticket: selected.name };
  });
}

export function registrations(db, event, filters = {}) {
  const query = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100).toLowerCase() : '';
  const ticket = typeof filters.ticket === 'string' && /^\d+$/.test(filters.ticket) ? Number(filters.ticket) : null;
  const date = typeof filters.date === 'string' && validDate(filters.date) ? filters.date : '';
  const phoneQuery = query.replace(/\D/g, '');
  return db.prepare(`
    SELECT * FROM registrations WHERE event_id = ? AND (? IS NULL OR ticket_id = ?)
    ORDER BY created_at DESC, reference
  `).all(event.id, ticket, ticket).map(row => ({ ...row, answers: JSON.parse(row.answers) }))
    .filter(row => (!date || wallTime(row.created_at, event.timezone).startsWith(date)) &&
      (!query || [row.name, row.email, row.phone].some(field => field.toLowerCase().includes(query)) ||
       (phoneQuery && /^[\d+ ()\-.]+$/.test(query) && row.phone.replace(/\D/g, '').includes(phoneQuery))));
}

export function csvFor(rows, fields = []) {
  const customLabels = entries => entries.filter(entry => !['name', 'email'].includes(entry.id)).map(entry => entry.label);
  const columns = [...new Set([...customLabels(fields), ...rows.flatMap(row => customLabels(row.answers))])];
  const headers = ['Registration ID', 'Name', 'Email', 'Phone', 'Ticket', 'Registered at (UTC)', ...columns];
  const values = rows.map(row => {
    const byLabel = new Map();
    for (const answer of row.answers.filter(entry => !['name', 'email'].includes(entry.id))) {
      const response = [answer.value].flat().filter(Boolean);
      byLabel.set(answer.label, [...(byLabel.get(answer.label) || []), ...response]);
    }
    return [row.reference, row.name, row.email, row.phone, row.ticket_name, row.created_at,
      ...columns.map(label => byLabel.get(label)?.join(' | ') || '')];
  });
  const quote = value => {
    const text = String(value);
    const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + [headers, ...values].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
