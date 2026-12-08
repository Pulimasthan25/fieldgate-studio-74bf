import { hashPassword } from '../src/auth.js';
import { config } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createEvent, register, updateTickets, ownedEvent } from '../src/events.js';
import { fieldDefaults, wallTime } from '../src/validation.js';

const email = 'organizer@example.test';
const password = 'FieldgateDemo26!';
const db = openDatabase(config().directory);
const existing = db.prepare('SELECT id FROM organizations WHERE email = ?').get(email);
if (existing) {
  console.log('The demo workspace already exists. Sign in as ' + email + '.');
  db.close();
  process.exit(0);
}

const name = 'Southbank Workshop';
const logo = '';
const description = 'Hands-on workshops for a local community of makers.';
const id = Number(db.prepare(`
  INSERT INTO organizations (name, email, phone, password_hash, logo, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
`).run(name, email, '+91 98765 43210', await hashPassword(password), logo, description, new Date().toISOString()).lastInsertRowid);
const timezone = 'Asia/Kolkata';
const nextDate = offset => wallTime(new Date(Date.now() + offset * 86400000).toISOString(), timezone).slice(0, 10);
const basics = {
  category: 'Arts & culture', timezone, format: 'In person', start_time: '10:00', end_time: '15:30',
  venue: 'Mill House Studio, Bengaluru', organizer: name, contact: email
};

const eventId = createEvent(db, id, {
  ...basics, title: 'Print Lab Open Day', event_date: nextDate(21),
  description: 'A hands-on afternoon of letterpress, risograph printing and paper experiments. No experience needed.'
});

createEvent(db, id, {
  ...basics, title: 'Paper Making for Beginners', event_date: nextDate(32),
  description: 'Make and finish a small set of sheets using recycled paper and pigments.'
});

const pastId = createEvent(db, id, {
  ...basics, title: 'Bookbinding Basics', event_date: nextDate(-14),
  description: 'A one-day workshop on folding, stitching and binding a small notebook.'
});

const event = ownedEvent(db, eventId, id);
const landing = {
  ...event.landing,
  color: '#a84228',
  font: 'editorial',
  intro: 'Try a print process you’ve never used and leave with a small edition of your own.',
  highlights: 'Three working print stations\nMaterials included\nSuitable for first-time printmakers',
  sections: [
    ...event.landing.sections,
    { id: 'schedule', type: 'Event schedule', title: 'The day at a glance', content: '10:00 am · Doors and introduction\n11:00 am · Print station demonstrations\n1:00 pm · Open printing session\n3:00 pm · Drying and swaps', image: '' },
    { id: 'faq', type: 'FAQs', title: 'What should I bring?', content: 'We provide paper and inks. Bring an apron or wear clothes you can get ink on.', image: '' }
  ]
};
const fields = [...fieldDefaults,
  { id: 'phone', label: 'Phone number', type: 'tel', required: false, options: [] },
  { id: 'station', label: 'Which print station interests you?', type: 'select', required: true, options: ['Letterpress', 'Risograph', 'Both'] }
];

db.prepare("UPDATE events SET state = 'published', landing = ?, fields = ? WHERE id = ?")
  .run(JSON.stringify(landing), JSON.stringify(fields), eventId);
db.prepare("UPDATE events SET state = 'published', closed = 1 WHERE id = ?").run(pastId);
updateTickets(db, event, {
  capacity: '36',
  tickets: JSON.stringify([{ name: 'General admission', quantity: 26 }, { name: 'Student pass', quantity: 16 }])
});
const ticket = String(db.prepare('SELECT id FROM tickets WHERE event_id = ? ORDER BY id LIMIT 1').get(eventId).id);
for (const [guest, station] of [['Anaya Rao', 'Risograph'], ['Tej Shah', 'Letterpress'], ['Reva Das', 'Both']]) {
  register(db, event.slug, { ticket, station, name: guest, email: guest.toLowerCase().replace(' ', '.') + '@example.test' });
}

console.log('Organizer: ' + email);
console.log('Demo password: ' + password);
console.log('Public event: /event/' + event.slug);
db.close();
