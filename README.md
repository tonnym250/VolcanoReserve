# VolcanoReserve

VolcanoReserve is a staff reservation system for Volcano Ridge Lodge & Tours.
It manages rooms, guest stays, scheduled activities, and tour participants.

## Application structure

- `frontend/`: HTML, CSS, and browser JavaScript served by Nginx.
- `backend/`: Node.js JSON API; Nginx forwards `/api/` requests to it.
- `database/init.sql`: MySQL schema, loaded the first time the database volume is created.
- `docker-compose.yml`: runs the frontend, API, and MySQL database together.

The database relationships are:

- A guest can have multiple room reservations and tour bookings.
- Each room reservation belongs to one guest and one room.
- Each tour booking belongs to one guest and one activity.
- A staff user can have multiple login sessions; deleting a staff user deletes those sessions.

## Run the application

1. In the root `.env` file, set `BOOTSTRAP_ADMIN_USERNAME` and
   `BOOTSTRAP_ADMIN_PASSWORD`. Use a unique password with at least 12 characters.
   The password is stored as a scrypt hash. Optionally set
   `BOOTSTRAP_STAFF_USERNAME` and `BOOTSTRAP_STAFF_PASSWORD` to create a staff
   account too. Bootstrap never changes an account that already exists.
2. Start the stack with `docker compose up --build`.
3. Open `http://localhost:8080` (or the configured `FRONTEND_PORT`) and sign in
   with that administrator account.

The database initialization script runs only when MySQL creates a new data
volume. If the schema changes on an existing installation, apply the required
migration to that database; restarting Compose does not rerun `init.sql`.

## Lecturer demo login

The project is **VolcanoReserve**. It supports Admin and Staff accounts; there
is no separate Lecturer account or role. A lecturer can use either demo account
on the shared sign-in page: `http://localhost:8082/login.html` (or replace
`8082` with the configured `FRONTEND_PORT`).

- Admin username: `admin` (`YXbWFtFNQbOK0fW9qlPqAp4f0iSzsfw58sbCIY64BII`)
- Staff username: `staff` (`DW8pXiCj8x-XHslSztYqZw6hu9q3kNcoTM5QxRrPZq4`)
- Admin password: the value of `BOOTSTRAP_ADMIN_PASSWORD` in the local root `.env`.
- Staff password: the value of `BOOTSTRAP_STAFF_PASSWORD` in the local root `.env`.

Actual passwords are intentionally kept out of this README and source control.
Use unique passwords of at least 12 characters. Bootstrap creates missing
accounts only; changing a bootstrap password in `.env` does not change the
password of an account that already exists.

## Forms and API

Staff sign-in establishes a server-side session stored in MySQL. Room, stay,
activity, and participant forms submit JSON to the API. The API validates inputs,
checks room-date conflicts and activity capacity, then writes records in a
transaction where related guest and booking rows must stay consistent.

The dashboard, rooms, reservations, and activities pages use these API routes:

- `POST /api/login`, `GET /api/session`, `POST /api/logout`
- `GET /api/dashboard`
- `GET/POST /api/rooms`, `PUT /api/rooms/:id`
- `GET/POST /api/reservations`, `PUT /api/reservations/:id`,
  `PATCH /api/reservations/:id/cancel`
- `GET/POST /api/activities`, `PUT /api/activities/:id`
- `GET/POST /api/tour-bookings`, `PATCH /api/tour-bookings/:id/cancel`

`GET /api/health` checks both the API and its database connection.
