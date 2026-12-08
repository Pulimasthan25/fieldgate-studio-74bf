# Fieldgate

Fieldgate is an event workspace for small organizations. An organizer can publish an event page, choose what the registration form asks, control the number of free tickets, and export participant details. A visitor can register without an account.

## Walkthrough

[Download the captioned walkthrough (MP4)](https://github.com/Pulimasthan25/fieldgate-studio-74bf/releases/download/demo-v1/fieldgate-walkthrough.mp4). It follows an organizer from signup through page design, registration setup and publication, then books a visitor ticket and exports the participant list.

## Run locally

Requires Node.js **22.16+** and npm. SQLite is bundled with Node, so there is no separate database service to install.

```sh
npm ci
npm run seed
npm start
```

Open [localhost:3000](http://localhost:3000). To use the seeded organizer workspace, sign in with:

| Email | Password |
| --- | --- |
| `organizer@example.test` | `FieldgateDemo26!` |

The seed adds an upcoming event with two ticket categories and three fictional participants, an unpublished draft, and a past event. Visit [Print Lab Open Day](http://localhost:3000/event/print-lab-open-day) to see the seeded public page. Skip the seed if you want to start with a clean workspace and sign up as a new organization.

The defaults live in [.env.example](.env.example). Copy it to `.env` to change the port, data directory, cookie settings or mail transport. By default, confirmation emails are written as `.eml` files in `data/outbox`. Set `SMTP_URL` to an SMTP provider or a sandbox to deliver emails over SMTP. For example, an implicit TLS connection uses `smtps://user:password@smtp.example.test:465`. URL-encode special characters in credentials. Set `MAIL_FROM` to a sender verified by your provider.

## What you can do

- **Organize events.** Create an organization, sign in and out, and view upcoming events, drafts, past events and recent registrations. Each event can have a banner and logo.
- **Design the landing page.** Pick a split or full-width cover, edit the headline and highlights, choose a font and accent color, add and reorder sections, and upload section images. Preview the saved page before publishing.
- **Build the registration form.** Add short text, long text, email, phone, number, dropdown, radio buttons, checkboxes and date fields. Set required fields and supply choices where applicable.
- **Control registration.** Set capacity per category and for the event overall. Choose opening and closing times. Publish, unpublish, pause, reopen, cancel, or permanently delete an event.
- **Register and manage guests.** Visitors see available tickets, choose a category, fill in the form and receive a confirmation ID. Organizers can inspect the saved answers, search by name, email or phone, filter by ticket and date, and download the filtered CSV.

## Stack and schema

**Express 5** handles HTTP and form submissions. **EJS** renders HTML on the server so public event pages work with standard forms and direct links. A small browser script handles section and field editing. **SQLite** keeps setup simple and provides foreign keys and transactions for the inventory check. **Nodemailer** renders the same confirmation message for local preview or SMTP.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ SESSIONS : signs_in
    ORGANIZATIONS ||--o{ EVENTS : owns
    EVENTS ||--o{ TICKETS : offers
    EVENTS ||--o{ REGISTRATIONS : receives
    TICKETS ||--o{ REGISTRATIONS : classifies
    ORGANIZATIONS {
        integer id PK
        text email UK
        text password_hash
        text logo
    }
    SESSIONS {
        text token_hash PK
        integer organization_id FK
        text expires_at
    }
    EVENTS {
        integer id PK
        integer organization_id FK
        text slug UK
        text state
        integer closed
        integer capacity
        text registration_start
        text registration_end
        json landing
        json fields
    }
    TICKETS {
        integer id PK
        integer event_id FK
        text name
        integer quantity
    }
    REGISTRATIONS {
        text reference PK
        integer event_id FK
        integer ticket_id FK
        text email
        json answers
        text created_at
    }
```

The full schema is in [src/schema.sql](src/schema.sql). Landing sections and form fields are ordered JSON documents because each is edited and read as a unit. Registrations store a snapshot of the answers and ticket name, so editing a form or ticket label leaves existing records readable.

### Follow a request

| Start here | What to look for |
| --- | --- |
| [src/app.js](src/app.js) | HTTP routes, organization/session guards, public visibility, and form responses |
| [src/events.js](src/events.js) | Ticket settings, reservation transaction, participant filters and CSV |
| [src/validation.js](src/validation.js) | Input rules, event-local time conversion and dynamic form validation |
| [src/auth.js](src/auth.js) | Scrypt password hashing, session token hashing and cookie settings |
| [public/main.js](public/main.js) | Landing, form and ticket editors, plus client-side form behavior |

Organizer routes resolve each event by both its ID and the signed-in organization ID. Passwords are salted and hashed with scrypt, session tokens are stored as hashes, and form posts carry a CSRF token. The registration transaction takes a SQLite write lock before checking both capacity limits and inserting a record. Concurrent requests for the last seat can therefore succeed only once.

## Assumptions and limitations

- An organization has one organizer account. Contact details are collected at signup, and visitors register using a name and email. Each email can register once per event.
- Events last one calendar day in a supported time zone. Registration opens immediately when the organizer publishes unless an opening time is set. Without a specified close time, registration closes when the event starts. An explicitly selected closing time takes precedence.
- Publishing exposes the current saved content. Changes saved to an already published event appear immediately. Unpublishing hides the landing page and its images. Cancelling a published event leaves a public cancellation notice and preserves its registrations. Deleting removes the event and its registrations.
- The app uses a single persistent storage directory for SQLite, uploaded files and the local outbox. Replaced or removed image files can remain on disk. For hosted use, mount that directory on persistent storage and terminate HTTPS at a trusted proxy with `COOKIE_SECURE=true`.
- SMTP failure leaves the registration intact and shows the visitor their confirmation ID. Failed deliveries need manual follow-up. Account recovery and invitations are outside the current organizer workflow.
- Bonus work includes two cover layouts and automated tests. The platform admin, QR tickets, participant file uploads, event video galleries, drag-and-drop and time-series charts were skipped.

## Verify

```sh
npm test
```

The integration test runs against an isolated SQLite database and exercises signup, draft and image visibility, publication, custom fields, sandbox email, duplicate prevention, concurrent requests for the last seat, organizer isolation, CSV export and event actions. Focused tests cover field types, time-zone conversion and CSV escaping.
