import { randomUUID } from 'node:crypto';

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function value(input, label, limit, required = true) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text && required) throw new Problem(label + ' is required.');
  if (text.length > limit) throw new Problem(label + ' must be ' + limit + ' characters or fewer.');
  return text;
}

export const validEmail = text => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
export const validPhone = text => /^\+?[\d .()-]{7,24}$/.test(text) && text.replace(/\D/g, '').length >= 7;
export const validDate = text => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) && new Date(text).toISOString().startsWith(text);
const validTime = text => /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
const allowed = (actual, options, label) => {
  if (!options.includes(actual)) throw new Problem('Choose a valid ' + label + '.');
  return actual;
};

export function integer(input, label, minimum, maximum = 100000) {
  const str = typeof input === 'string' || typeof input === 'number' ? String(input) : '';
  const number = Number(str);
  if (!/^\d+$/.test(str) || number < minimum || number > maximum) {
    throw new Problem(label + ' must be a whole number from ' + minimum + ' to ' + maximum + '.');
  }
  return number;
}

export const timezones = ['Asia/Kolkata', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Asia/Singapore', 'Asia/Dubai', 'Australia/Sydney'];
export const categories = ['Technology', 'Arts & culture', 'Business', 'Education', 'Community', 'Health & wellness', 'Other'];
export const sectionTypes = ['About the event', 'Event schedule', 'Speakers / guests', 'Sponsors', 'Venue details', 'FAQs', 'Contact information'];
export const fieldTypes = {
  text: 'Short text', textarea: 'Long text', email: 'Email', tel: 'Phone',
  number: 'Number', select: 'Dropdown', radio: 'Radio buttons', checkbox: 'Checkboxes', date: 'Date'
};
export const hasOptions = type => ['select', 'radio', 'checkbox'].includes(type);
export const fonts = { modern: 'Modern sans', editorial: 'Editorial serif', mono: 'Monospace' };
export const layouts = { split: 'Split cover', full: 'Full-width cover' };
export const fieldDefaults = [
  { id: 'name', label: 'Full name', type: 'text', required: true, options: [] },
  { id: 'email', label: 'Email address', type: 'email', required: true, options: [] }
];
export const landingDefaults = { heading: '', intro: '', highlights: '', color: '#b43a22', font: 'modern', layout: 'split', sections: [] };

export function eventDetails(body) {
  const event = {
    title: value(body.title, 'Event name', 100),
    description: value(body.description, 'Description', 4000),
    category: allowed(body.category, categories, 'category'),
    event_date: value(body.event_date, 'Event date', 10),
    start_time: value(body.start_time, 'Start time', 5),
    end_time: value(body.end_time, 'End time', 5),
    timezone: allowed(body.timezone, timezones, 'time zone'),
    format: allowed(body.format, ['In person', 'Online'], 'event format'),
    venue: value(body.venue, 'Venue or online location', 250),
    organizer: value(body.organizer, 'Organizer', 120),
    contact: value(body.contact, 'Contact email', 254)
  };
  if (!validDate(event.event_date)) throw new Problem('Enter a valid event date.');
  if (!validTime(event.start_time) || !validTime(event.end_time) || event.end_time <= event.start_time) {
    throw new Problem('End time must be after start time on the same day.');
  }
  localInstant(event.event_date + 'T' + event.start_time, event.timezone);
  localInstant(event.event_date + 'T' + event.end_time, event.timezone);
  if (!validEmail(event.contact)) throw new Problem('Enter a valid contact email.');
  return event;
}

// Convert a local wall time in the chosen IANA zone to an ISO instant.
export function localInstant(text, zone) {
  if (typeof text !== 'string' || !validDate(text.slice(0, 10)) ||
      text.at(10) !== 'T' || !validTime(text.slice(11))) {
    throw new Problem('Enter valid registration dates and times.');
  }
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23'
  });
  const wallTime = Date.parse(text + 'Z');
  let instant = wallTime;
  for (let i = 0; i < 3; i++) {
    const local = format.format(instant).replace(' ', 'T');
    if (local === text) return new Date(instant).toISOString();
    instant += wallTime - Date.parse(local + 'Z');
  }
  throw new Problem('That local time does not exist in the selected time zone.');
}

export function wallTime(instant, zone) {
  if (!instant) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
    minute: '2-digit', hourCycle: 'h23'
  }).format(new Date(instant)).replace(' ', 'T');
}

export function items(input, maximum, label) {
  try {
    const result = JSON.parse(input);
    if (Array.isArray(result) && result.length <= maximum &&
        result.every(item => item && typeof item === 'object' && !Array.isArray(item))) return result;
  } catch {
    // Malformed editor data is reported with the same validation message.
  }
  throw new Problem(label + ' may contain up to ' + maximum + ' items.');
}

export function landingPage(body, previous) {
  const color = value(body.color, 'Accent color', 7);
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Problem('Choose a valid accent color.');
  const images = new Map(previous.sections.map(section => [section.id, section.image]));
  const seen = new Set();
  const sections = items(body.sections, 20, 'The landing page').map(section => {
    const id = /^[\w-]{1,48}$/.test(section.id) && !seen.has(section.id) ? section.id : randomUUID();
    seen.add(id);
    return {
      id, type: allowed(section.type, sectionTypes, 'section type'),
      title: value(section.title, 'Section title', 100),
      content: value(section.content, 'Section content', 4000, false),
      image: images.get(id) || ''
    };
  });
  return {
    heading: value(body.heading, 'Page headline', 120, false),
    intro: value(body.intro, 'Introduction', 4000, false),
    highlights: value(body.highlights, 'Highlights', 1200, false),
    color, font: allowed(body.font, Object.keys(fonts), 'font'),
    layout: allowed(body.layout, Object.keys(layouts), 'layout'), sections
  };
}

export function formFields(body, previous) {
  const existing = new Set(previous.map(field => field.id));
  const seen = new Set(fieldDefaults.map(field => field.id));
  const labels = new Set(fieldDefaults.map(field => field.label.toLowerCase()));
  return [...fieldDefaults, ...items(body.fields, 20, 'The registration form').map(field => {
    const id = existing.has(field.id) && !seen.has(field.id) ? field.id : randomUUID();
    seen.add(id);
    const type = allowed(field.type, Object.keys(fieldTypes), 'field type');
    const options = hasOptions(type)
      ? [...new Set(value(field.options, 'Options', 1600).split(/\r?\n/).map(option => option.trim()).filter(Boolean))]
      : [];
    if (hasOptions(type) && (!options.length || options.length > 20 || options.some(option => option.length > 100))) {
      throw new Problem('Enter 1 to 20 options, each up to 100 characters.');
    }
    const label = value(field.label, 'Field label', 100);
    if (labels.has(label.toLowerCase())) throw new Problem('Use a different label for each registration field.');
    labels.add(label.toLowerCase());
    return { id, type, label, required: field.required === true, options };
  })];
}

export function readAnswers(fields, input) {
  const problems = {};
  const answers = fields.map(field => {
    const raw = input[field.id];
    const isMultiple = field.type === 'checkbox';
    const response = isMultiple ? [...new Set([raw].flat().filter(item => typeof item === 'string'))] :
      typeof raw === 'string' ? raw.trim() : '';
    const fail = message => { problems[field.id] = message; };
    if (!response.length) {
      if (field.required) fail('This field is required.');
    } else if (!isMultiple && response.length > (field.type === 'textarea' ? 4000 : field.type === 'email' ? 254 : field.id === 'name' ? 120 : 500)) {
      fail('This answer is too long.');
    } else if (field.type === 'email' && !validEmail(response)) {
      fail('Enter a valid email address.');
    } else if (field.type === 'tel' && !validPhone(response)) {
      fail('Enter a valid phone number.');
    } else if (field.type === 'number' && (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(response) || !Number.isFinite(Number(response)))) {
      fail('Enter a valid number.');
    } else if (field.type === 'date' && !validDate(response)) {
      fail('Enter a valid date.');
    } else if (hasOptions(field.type) && ![response].flat().every(option => field.options.includes(option))) {
      fail('Choose from the listed options.');
    }
    return { id: field.id, label: field.label, value: response };
  });
  return { answers, problems };
}
