import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { checkPassword, cookieContext, endSession, hashPassword, session } from './auth.js';
import { openDatabase } from './db.js';
import {
  availability, createEvent, csvFor, ownedEvent, publicEvent, register, registrations, ticketCounts, updateDetails, updateTickets
} from './events.js';
import { confirmationMailer } from './mail.js';
import { saveImage, upload } from './media.js';
import {
  categories, eventDetails, fieldTypes, fonts, formFields, hasOptions, landingPage, layouts, Problem, sectionTypes, timezones,
  validEmail, validPhone, value, wallTime
} from './validation.js';

const pathFromRoot = path => fileURLToPath(new URL('../' + path, import.meta.url));
const stages = { details: 'Event details', page: 'Landing page', form: 'Registration form', tickets: 'Tickets & capacity', participants: 'Participants' };
const mediaFields = upload.fields([{ name: 'banner', maxCount: 1 }, { name: 'logo', maxCount: 1 }]);
const formattedDate = (iso, options = {}) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC', ...options })
  .format(new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso));
const eventMoment = time => new Intl.DateTimeFormat('en', { timeStyle: 'short', timeZone: 'UTC' })
  .format(new Date('2000-01-01T' + time + 'Z'));
const stateLabel = event => ({ published: event.closed ? 'Registration closed' : 'Published', draft: 'Draft', cancelled: 'Cancelled' })[event.state];

function verifyCsrf(req, _res, next) {
  const actual = req.body?._csrf;
  const expected = _res.locals.csrf;
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual) ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    return next(new Problem('This form has expired. Reload the page and try again.', 403));
  }
  next();
}

function handleForm(render, submit) {
  return async (req, res) => {
    try {
      await submit(req, res);
    } catch (error) {
      if (!(error instanceof Problem) || error.status >= 500) throw error;
      render(req, res.status(error.status), error.message);
    }
  };
}

function parseDraft(raw, fallback) {
  try {
    const result = JSON.parse(raw);
    return Array.isArray(result) ? result.filter(item => item && typeof item === 'object') : fallback;
  } catch {
    return fallback;
  }
}

export function createApp(settings) {
  const app = express();
  const db = openDatabase(settings.directory);
  const sendConfirmation = confirmationMailer(settings);
  const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new Problem('Too many sign-in attempts. Try again in a few minutes.', 429)) });
  const registrationLimit = rateLimit({ windowMs: 60 * 1000, limit: 45, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new Problem('Too many registration requests. Try again in a minute.', 429)) });
  if (settings.secureCookies) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', pathFromRoot('views'));
  Object.assign(app.locals, {
    formattedDate, eventMoment, stateLabel, stages, categories, timezones, sectionTypes, fieldTypes, fonts, layouts, hasOptions, wallTime
  });
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      styleSrc: ["'self'", "'unsafe-inline'"], formAction: ["'self'"], upgradeInsecureRequests: settings.secureCookies ? [] : null
    } }
  }));
  app.use('/assets', express.static(pathFromRoot('public'), { maxAge: '1h', index: false }));
  app.use(express.urlencoded({ extended: false, limit: '256kb', parameterLimit: 250 }));
  app.use(cookieContext(db, settings.secureCookies));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.locals.saved = req.query.saved === '1';
    next();
  });

  const requireOrg = (req, res, next) => req.organization ? next() : res.redirect(303, '/login');
  const mediaAccess = db.prepare(`
    SELECT 1 FROM organizations WHERE id = @owner AND logo = @url
    UNION ALL
    SELECT 1 FROM events e WHERE (e.organization_id = @owner OR e.state IN ('published', 'cancelled'))
      AND (e.banner = @url OR e.logo = @url OR EXISTS (
        SELECT 1 FROM json_each(e.landing, '$.sections') s WHERE json_extract(s.value, '$.image') = @url
      ))
    LIMIT 1
  `);
  app.get('/media/:file', (req, res) => {
    const file = req.params.file;
    if (!/^[a-f0-9]{36}\.(png|jpg|webp)$/.test(file) ||
        !mediaAccess.get({ owner: req.organization?.id ?? null, url: '/media/' + file })) {
      throw new Problem('This image could not be found.', 404);
    }
    res.sendFile(file, { root: join(settings.directory, 'uploads'), cacheControl: false });
  });
  app.get('/', (req, res) => req.organization ? res.redirect('/dashboard') : res.render('home', { title: 'Fieldgate' }));
  const authView = mode => (req, res, error = '') => res.render('auth', {
    title: mode === 'signup' ? 'Create an account' : 'Sign in', mode, error, data: req.body || {}
  });
  for (const mode of ['login', 'signup']) {
    app.get('/' + mode, (req, res) => req.organization ? res.redirect('/dashboard') : authView(mode)(req, res));
  }
  app.post('/signup', authLimit, upload.single('logo'), verifyCsrf, handleForm(authView('signup'), async (req, res) => {
    const name = value(req.body.name, 'Organization name', 100);
    const email = value(req.body.email, 'Email', 254).toLowerCase();
    const phone = value(req.body.phone, 'Phone number', 24);
    const description = value(req.body.description, 'Description', 1000);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!validEmail(email)) throw new Problem('Enter a valid email address.');
    if (!validPhone(phone)) throw new Problem('Enter a valid phone number.');
    if (password.length < 10 || password.length > 128) throw new Problem('Use a password with 10 to 128 characters.');
    const passwordHash = await hashPassword(password);
    if (db.prepare('SELECT id FROM organizations WHERE email = ?').get(email)) {
      throw new Problem('An organization already uses this email address.');
    }
    const logo = saveImage(settings.directory, req.file);
    const result = db.prepare(`
      INSERT INTO organizations (name, email, phone, password_hash, logo, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, email, phone, passwordHash, logo, description, new Date().toISOString());
    endSession(db, req, res, settings.secureCookies);
    session(db, res, Number(result.lastInsertRowid), settings.secureCookies);
    res.redirect(303, '/dashboard');
  }));
  app.post('/login', authLimit, verifyCsrf, handleForm(authView('login'), async (req, res) => {
    const email = value(req.body.email, 'Email', 254).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const account = db.prepare('SELECT id, password_hash FROM organizations WHERE email = ?').get(email);
    if (password.length > 128 || !(await checkPassword(password, account?.password_hash)) || !account) {
      throw new Problem('The email address or password was incorrect.', 401);
    }
    endSession(db, req, res, settings.secureCookies);
    session(db, res, account.id, settings.secureCookies);
    res.redirect(303, '/dashboard');
  }));
  app.post('/logout', verifyCsrf, (req, res) => {
    endSession(db, req, res, settings.secureCookies);
    res.redirect(303, '/login');
  });

  app.get('/dashboard', requireOrg, (req, res) => {
    const id = req.organization.id;
    const events = db.prepare(`
      SELECT e.*, (SELECT COUNT(*) FROM registrations WHERE event_id = e.id) AS registered
      FROM events e WHERE organization_id = ? ORDER BY event_date, start_time, id
    `).all(id);
    const upcoming = [];
    const past = [];
    const now = new Date().toISOString();
    for (const event of events) {
      const localNow = wallTime(now, event.timezone);
      (event.event_date + 'T' + event.end_time >= localNow && event.state !== 'cancelled' ? upcoming : past).push(event);
    }
    const recent = db.prepare(`
      SELECT r.name, r.ticket_name, r.created_at, e.title, e.id, e.timezone FROM registrations r
      JOIN events e ON e.id = r.event_id WHERE e.organization_id = ? ORDER BY r.created_at DESC LIMIT 5
    `).all(id);
    res.render('dashboard', {
      title: 'Overview', events, upcoming, past: past.reverse(), recent,
      active: upcoming.filter(event => event.state === 'published' && !event.closed).length,
      total: events.reduce((sum, event) => sum + event.registered, 0)
    });
  });

  function newView(req, res, error = '') {
    res.render('event-new', {
      title: 'New event', error,
      data: req.body?.title !== undefined ? req.body : {
        category: 'Technology', format: 'In person', timezone: 'Asia/Kolkata',
        organizer: req.organization.name, contact: req.organization.email
      }
    });
  }
  app.get('/events/new', requireOrg, (req, res) => newView(req, res));
  app.post('/events', requireOrg, mediaFields, verifyCsrf, handleForm(newView, (req, res) => {
    const details = eventDetails(req.body);
    const banner = saveImage(settings.directory, req.files.banner?.[0]);
    const logo = saveImage(settings.directory, req.files.logo?.[0]);
    const id = createEvent(db, req.organization.id, details, { banner, logo });
    res.redirect(303, '/events/' + id + '/page');
  }));

  app.use('/events/:id', requireOrg, (req, res, next) => {
    req.event = ownedEvent(db, req.params.id, req.organization.id);
    next();
  });
  app.get('/events/:id', (req, res) => res.redirect('/events/' + req.event.id + '/details'));

  function editor(stage) {
    return (req, res, error = '') => {
      const event = req.event;
      const body = req.method === 'POST' ? req.body || {} : {};
      const tickets = ticketCounts(db, event.id);
      const filters = Object.fromEntries(['q', 'ticket', 'date'].map(key => [key, typeof req.query[key] === 'string' ? req.query[key] : '']));
      const exportParams = new URLSearchParams(Object.entries(filters).filter(([, val]) => val));
      res.render('event-editor', {
        title: event.title, event, stage, error, tickets, filters, exportParams,
        status: availability(event, tickets), data: { ...event, ...body },
        landing: { ...event.landing, ...Object.fromEntries(['heading', 'intro', 'highlights', 'color', 'font', 'layout']
          .filter(key => typeof body[key] === 'string').map(key => [key, body[key]])) },
        sectionDraft: parseDraft(body.sections, event.landing.sections),
        fieldDraft: parseDraft(body.fields, event.fields.slice(2).map(field => ({ ...field, options: field.options.join('\n') }))),
        ticketDraft: parseDraft(body.tickets, tickets),
        rows: stage === 'participants' ? registrations(db, event, filters) : []
      });
    };
  }

  for (const stage of Object.keys(stages)) app.get('/events/:id/' + stage, (req, res) => editor(stage)(req, res));
  const redirectStage = (res, event, stage) => res.redirect(303, '/events/' + event.id + '/' + stage + '?saved=1');

  app.post('/events/:id/details', mediaFields, verifyCsrf, handleForm(editor('details'), (req, res) => {
    const details = eventDetails(req.body);
    const { event } = req;
    const banner = saveImage(settings.directory, req.files.banner?.[0], req.body.remove_banner ? '' : event.banner);
    const logo = saveImage(settings.directory, req.files.logo?.[0], req.body.remove_logo ? '' : event.logo);
    updateDetails(db, event, details, { banner, logo });
    redirectStage(res, event, 'details');
  }));

  app.post('/events/:id/page', upload.any(), verifyCsrf, handleForm(editor('page'), (req, res) => {
    const { event } = req;
    const landing = landingPage(req.body, event.landing);
    const oldKeys = parseDraft(req.body.sections, []);
    const imageByField = new Map(req.files.map(file => [file.fieldname, file]));
    landing.sections.forEach((section, index) => {
      section.image = saveImage(settings.directory, imageByField.get('image_' + oldKeys[index]?.id),
        oldKeys[index]?.removeImage === true ? '' : section.image);
    });
    const banner = saveImage(settings.directory, imageByField.get('banner'), req.body.remove_banner ? '' : event.banner);
    db.prepare('UPDATE events SET landing = ?, banner = ? WHERE id = ?').run(JSON.stringify(landing), banner, event.id);
    redirectStage(res, event, 'page');
  }));

  app.post('/events/:id/form', verifyCsrf, handleForm(editor('form'), (req, res) => {
    const fields = formFields(req.body, req.event.fields);
    db.prepare('UPDATE events SET fields = ? WHERE id = ?').run(JSON.stringify(fields), req.event.id);
    redirectStage(res, req.event, 'form');
  }));

  app.post('/events/:id/tickets', verifyCsrf, handleForm(editor('tickets'), (req, res) => {
    updateTickets(db, req.event, req.body);
    redirectStage(res, req.event, 'tickets');
  }));

  app.get('/events/:id/preview', (req, res) => publicView(req, res, { event: req.event, preview: true }));
  app.get('/events/:id/participants.csv', (req, res) => {
    res.attachment(req.event.slug + '-participants.csv').type('text/csv')
      .send(csvFor(registrations(db, req.event, req.query), req.event.fields));
  });
  app.get('/events/:id/participants/:reference', (req, res) => {
    const row = db.prepare('SELECT * FROM registrations WHERE event_id = ? AND reference = ?').get(req.event.id, req.params.reference);
    if (!row) throw new Problem('This registration could not be found.', 404);
    res.render('participant', { title: row.name, event: req.event, row, answers: JSON.parse(row.answers) });
  });

  app.post('/events/:id/action', verifyCsrf, (req, res) => {
    const { event } = req;
    const action = req.body.action;
    if (action === 'delete') {
      db.prepare('DELETE FROM events WHERE id = ?').run(event.id);
      return res.redirect(303, '/dashboard');
    }
    const actions = {
      publish: ['published', event.closed], unpublish: ['draft', event.closed],
      close: [event.state, 1], reopen: [event.state, 0], cancel: ['cancelled', 1]
    };
    if (!Object.hasOwn(actions, action) || event.state === 'cancelled' ||
        (action === 'cancel' && event.state !== 'published')) throw new Problem('That action is unavailable.', 409);
    db.prepare('UPDATE events SET state = ?, closed = ? WHERE id = ?').run(...actions[action], event.id);
    const stage = Object.hasOwn(stages, req.body.stage) ? req.body.stage : 'details';
    redirectStage(res, event, stage);
  });

  function publicView(req, res, { event, preview = false, error = '', problems = {} }) {
    const tickets = ticketCounts(db, event.id);
    res.render('public-event', {
      title: event.landing.heading || event.title, event, tickets, preview, error, problems,
      status: availability(event, tickets), data: req.body || {}
    });
  }
  app.get('/event/:slug', (req, res) => publicView(req, res, { event: publicEvent(db, req.params.slug) }));
  app.post('/event/:slug/register', registrationLimit, verifyCsrf, async (req, res) => {
    const event = publicEvent(db, req.params.slug);
    let result;
    try {
      result = register(db, event.slug, req.body);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      return publicView(req, res.status(error.status), { event, error: error.message });
    }
    if (result.problems) {
      return publicView(req, res.status(422), { event, error: 'Check the highlighted answers and try again.', problems: result.problems });
    }
    let mail = 'failed';
    try {
      mail = await sendConfirmation(result);
    } catch (error) {
      console.error('Confirmation delivery failed for ' + result.reference, error.code || error.name);
    }
    res.redirect(303, '/confirmation/' + result.reference + '?mail=' + mail);
  });

  app.get('/confirmation/:reference', (req, res) => {
    const receipt = db.prepare(`
      SELECT r.reference, r.ticket_name, e.title, e.event_date, e.start_time, e.timezone FROM registrations r
      JOIN events e ON e.id = r.event_id WHERE r.reference = ?
    `).get(req.params.reference);
    if (!receipt) throw new Problem('This confirmation could not be found.', 404);
    const mail = ['sent', 'sandbox', 'failed'].includes(req.query.mail) ? req.query.mail : '';
    res.render('confirmation', { title: 'Registration confirmed', receipt, mail });
  });

  app.use((_req, _res, next) => next(new Problem('This page could not be found.', 404)));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    let message = error.message;
    if (error.name === 'MulterError') {
      status = 400;
      message = 'Check the image format and size. Each file can be up to 3 MB.';
    }
    if (status >= 500) {
      console.error(error);
      message = 'Something went wrong. Try again in a moment.';
    }
    res.status(status).render('error', { title: status === 404 ? 'Page unavailable' : 'There was a problem', status, message });
  });
  return { app, db };
}
