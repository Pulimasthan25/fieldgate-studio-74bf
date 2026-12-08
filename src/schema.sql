CREATE TABLE IF NOT EXISTS organizations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  logo TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  event_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  format TEXT NOT NULL CHECK(format IN ('In person', 'Online')),
  venue TEXT NOT NULL,
  organizer TEXT NOT NULL,
  contact TEXT NOT NULL,
  banner TEXT NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft', 'published', 'cancelled')),
  closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0, 1)),
  capacity INTEGER NOT NULL DEFAULT 100 CHECK(capacity > 0),
  registration_start TEXT,
  registration_end TEXT,
  landing TEXT NOT NULL CHECK(json_valid(landing)),
  fields TEXT NOT NULL CHECK(json_valid(fields)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS events_organization ON events(organization_id, event_date);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  UNIQUE(id, event_id)
) STRICT;
CREATE INDEX IF NOT EXISTS tickets_event ON tickets(event_id);

CREATE TABLE IF NOT EXISTS registrations (
  reference TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  ticket_id INTEGER NOT NULL,
  ticket_name TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  phone TEXT NOT NULL DEFAULT '',
  answers TEXT NOT NULL CHECK(json_valid(answers)),
  created_at TEXT NOT NULL,
  UNIQUE(event_id, email),
  FOREIGN KEY(ticket_id, event_id) REFERENCES tickets(id, event_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS registrations_event_date ON registrations(event_id, created_at);
CREATE INDEX IF NOT EXISTS registrations_ticket ON registrations(ticket_id);
