const http = require('http');
const crypto = require('crypto');
const { promisify } = require('util');
const mysql = require('mysql2/promise');

const PORT = Number(process.env.PORT || 3000);
const SESSION_DURATION_HOURS = 12;
const scrypt = promisify(crypto.scrypt);
const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'volcano_user',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'volcanoreserve',
    waitForConnections: true,
    connectionLimit: 10,
    dateStrings: true
});

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function send(res, status, body, headers) {
    res.writeHead(status, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    }, headers || {}));
    res.end(JSON.stringify(body));
}

function parseCookies(header) {
    return Object.fromEntries((header || '').split(';').map(function (part) {
        const separator = part.indexOf('=');
        if (separator < 0) return null;
        return [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    }).filter(Boolean));
}

function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await scrypt(password, salt, 64);
    return salt + ':' + hash.toString('hex');
}

async function verifyPassword(password, storedHash) {
    const parts = String(storedHash || '').split(':');
    if (parts.length !== 2 || !/^[a-f0-9]{32}$/.test(parts[0]) || !/^[a-f0-9]{128}$/.test(parts[1])) {
        return false;
    }
    const candidate = await scrypt(password, parts[0], 64);
    return crypto.timingSafeEqual(candidate, Buffer.from(parts[1], 'hex'));
}

async function bootstrapUsers() {
    const accounts = [
        {
            username: (process.env.BOOTSTRAP_ADMIN_USERNAME || '').trim(),
            password: process.env.BOOTSTRAP_ADMIN_PASSWORD || '',
            role: 'Admin'
        },
        {
            username: (process.env.BOOTSTRAP_STAFF_USERNAME || '').trim(),
            password: process.env.BOOTSTRAP_STAFF_PASSWORD || '',
            role: 'Staff'
        }
    ];

    for (const account of accounts) {
        if (!account.username && !account.password) continue;
        if (!account.username || account.password.length < 12) {
            throw new Error('Set both bootstrap ' + account.role.toLowerCase() +
                ' variables and use a password of at least 12 characters.');
        }

        const [existing] = await db.execute(
            'SELECT user_id FROM staff_users WHERE username = ?',
            [account.username]
        );
        if (existing.length) continue;

        if (account.role === 'Admin') {
            const [users] = await db.query('SELECT user_id FROM staff_users LIMIT 1');
            if (users.length) continue;
        }

        await db.execute(
            'INSERT INTO staff_users (username, password_hash, role) VALUES (?, ?, ?)',
            [account.username, await hashPassword(account.password), account.role]
        );
        console.log('Created the configured initial ' + account.role.toLowerCase() + ' account.');
    }
}

async function readJson(req) {
    let body = '';
    for await (const chunk of req) {
        body += chunk;
        if (body.length > 1024 * 1024) throw new HttpError(413, 'Request body is too large.');
    }
    if (!body) return {};
    try {
        const data = JSON.parse(body);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('Expected a JSON object.');
        }
        return data;
    } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Request body must be valid JSON.');
    }
}

function text(value, label, maxLength, optional) {
    const result = String(value == null ? '' : value).trim();
    if (!result && !optional) throw new HttpError(400, label + ' is required.');
    if (result.length > maxLength) throw new HttpError(400, label + ' is too long.');
    return result || null;
}

function positiveId(value, label) {
    const result = Number(value);
    if (!Number.isSafeInteger(result) || result < 1) throw new HttpError(400, label + ' is invalid.');
    return result;
}

function numberValue(value, label, integer, minimum) {
    const result = Number(value);
    if (!Number.isFinite(result) || result < minimum || (integer && !Number.isInteger(result))) {
        throw new HttpError(400, label + ' is invalid.');
    }
    return result;
}

function oneOf(value, options, label) {
    if (!options.includes(value)) throw new HttpError(400, label + ' is invalid.');
    return value;
}

function validDate(value, label) {
    const result = text(value, label, 10, false);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) throw new HttpError(400, label + ' must be a valid date.');
    const date = new Date(result + 'T00:00:00Z');
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== result) {
        throw new HttpError(400, label + ' must be a valid date.');
    }
    return result;
}

function validDateTime(value, label) {
    const result = text(value, label, 16, false);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(result)) {
        throw new HttpError(400, label + ' must be a valid date and time.');
    }
    validDate(result.slice(0, 10), label);
    const hour = Number(result.slice(11, 13));
    const minute = Number(result.slice(14, 16));
    if (hour > 23 || minute > 59) throw new HttpError(400, label + ' must be a valid date and time.');
    return result.replace('T', ' ') + ':00';
}

function guestFields(data) {
    const fullName = text(data.fullName, 'Guest name', 150, false);
    const email = text(data.email, 'Email', 254, true);
    const phone = text(data.phone, 'Phone', 40, true);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpError(400, 'Email must be valid.');
    }
    return { fullName, email, phone };
}

async function saveGuest(connection, guest, existingGuestId) {
    if (existingGuestId) {
        await connection.execute(
            'UPDATE guests SET full_name = ?, email = ?, phone = ? WHERE guest_id = ?',
            [guest.fullName, guest.email, guest.phone, existingGuestId]
        );
        return existingGuestId;
    }

    if (guest.email || guest.phone) {
        const [matches] = await connection.execute(
            'SELECT guest_id FROM guests WHERE (email IS NOT NULL AND email = ?) OR (phone IS NOT NULL AND phone = ?) LIMIT 1',
            [guest.email, guest.phone]
        );
        if (matches.length) {
            await connection.execute(
                'UPDATE guests SET full_name = ?, email = ?, phone = ? WHERE guest_id = ?',
                [guest.fullName, guest.email, guest.phone, matches[0].guest_id]
            );
            return matches[0].guest_id;
        }
    }

    const [result] = await connection.execute(
        'INSERT INTO guests (full_name, email, phone) VALUES (?, ?, ?)',
        [guest.fullName, guest.email, guest.phone]
    );
    return result.insertId;
}

async function transaction(work) {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const result = await work(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function requireSession(req) {
    const token = parseCookies(req.headers.cookie).volcano_session;
    if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new HttpError(401, 'Please sign in to continue.');
    const [rows] = await db.execute(
        'SELECT u.user_id, u.username, u.role FROM staff_sessions s JOIN staff_users u ON u.user_id = s.user_id WHERE s.token_hash = ? AND s.expires_at > NOW()',
        [hashToken(token)]
    );
    if (!rows.length) throw new HttpError(401, 'Your staff session has expired. Sign in again.');
    return { token, user: rows[0] };
}

async function createSession(userId, req) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.execute(
        'INSERT INTO staff_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))',
        [hashToken(token), userId, SESSION_DURATION_HOURS]
    );
    const secure = Boolean(req.socket.encrypted);
    return 'volcano_session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
        (SESSION_DURATION_HOURS * 60 * 60) + (secure ? '; Secure' : '');
}

function roomInput(data) {
    return {
        number: text(data.number, 'Room number', 20, false),
        type: text(data.type, 'Room type', 80, false),
        rate: numberValue(data.rate, 'Rate per night', false, 0),
        status: oneOf(data.status, ['Available', 'Maintenance'], 'Room status')
    };
}

async function listRooms() {
    const [rows] = await db.query(
        'SELECT room_id AS id, room_number AS number, room_type AS type, price_per_night AS rate, status FROM rooms ORDER BY room_number'
    );
    return rows;
}

async function listReservations() {
    const [rows] = await db.query(
        `SELECT r.reservation_id AS id, g.full_name AS guest, g.email, g.phone,
                COALESCE(NULLIF(g.email, ''), NULLIF(g.phone, ''), 'No contact') AS contact,
                CONCAT(ro.room_number, ' · ', ro.room_type) AS room,
                ro.room_number AS roomNumber, r.room_id AS roomId,
                DATE_FORMAT(r.check_in, '%Y-%m-%d') AS checkIn,
                DATE_FORMAT(r.check_out, '%Y-%m-%d') AS checkOut,
                r.booking_source AS source, r.reservation_status AS status
         FROM room_reservations r
         JOIN guests g ON g.guest_id = r.guest_id
         JOIN rooms ro ON ro.room_id = r.room_id
         ORDER BY r.check_in DESC, r.reservation_id DESC`
    );
    return rows;
}

async function listActivities() {
    const [rows] = await db.query(
        `SELECT a.activity_id AS id, a.activity_name AS name, a.description,
                DATE_FORMAT(a.scheduled_at, '%Y-%m-%dT%H:%i') AS date,
                a.capacity, a.price_per_person AS price, a.status,
                COALESCE(SUM(CASE WHEN b.booking_status = 'Confirmed' THEN b.participants ELSE 0 END), 0) AS booked
         FROM activities a
         LEFT JOIN tour_bookings b ON b.activity_id = a.activity_id
         GROUP BY a.activity_id
         ORDER BY a.scheduled_at`
    );
    return rows.map(function (row) {
        row.booked = Number(row.booked);
        return row;
    });
}

async function listTourBookings() {
    const [rows] = await db.query(
        `SELECT b.booking_id AS id, g.full_name AS guest,
                a.activity_name AS activity,
                DATE_FORMAT(a.scheduled_at, '%Y-%m-%dT%H:%i') AS date,
                b.participants, b.booking_source AS source, b.booking_status AS status
         FROM tour_bookings b
         JOIN guests g ON g.guest_id = b.guest_id
         JOIN activities a ON a.activity_id = b.activity_id
         ORDER BY b.created_at DESC, b.booking_id DESC`
    );
    return rows;
}

async function dashboard() {
    const [roomCounts] = await db.query(
        `SELECT COUNT(*) AS total,
                SUM(status = 'Maintenance') AS maintenance,
                SUM(status = 'Available' AND NOT EXISTS (
                    SELECT 1 FROM room_reservations r
                    WHERE r.room_id = rooms.room_id
                      AND r.reservation_status IN ('Pending', 'Confirmed')
                      AND r.check_in <= CURRENT_DATE AND r.check_out > CURRENT_DATE
                )) AS available,
                SUM(status = 'Available' AND EXISTS (
                    SELECT 1 FROM room_reservations r
                    WHERE r.room_id = rooms.room_id
                      AND r.reservation_status IN ('Pending', 'Confirmed')
                      AND r.check_in <= CURRENT_DATE AND r.check_out > CURRENT_DATE
                )) AS reserved
         FROM rooms`
    );
    const [arrivals] = await db.query(
        `SELECT r.reservation_id AS id, g.full_name AS guest, r.booking_source AS source,
                ro.room_number AS roomNumber,
                CONCAT(ro.room_number, ' · ', ro.room_type) AS room,
                DATE_FORMAT(r.check_in, '%Y-%m-%d') AS checkIn,
                DATE_FORMAT(r.check_out, '%Y-%m-%d') AS checkOut,
                r.reservation_status AS status
         FROM room_reservations r
         JOIN guests g ON g.guest_id = r.guest_id
         JOIN rooms ro ON ro.room_id = r.room_id
         WHERE r.reservation_status IN ('Pending', 'Confirmed') AND r.check_in >= CURRENT_DATE
         ORDER BY r.check_in, r.reservation_id
         LIMIT 8`
    );
    const [activityRows] = await db.query(
        `SELECT a.activity_id AS id, a.activity_name AS name, a.capacity,
                DATE_FORMAT(a.scheduled_at, '%Y-%m-%dT%H:%i') AS date,
                COALESCE(SUM(CASE WHEN b.booking_status = 'Confirmed' THEN b.participants ELSE 0 END), 0) AS booked
         FROM activities a
         LEFT JOIN tour_bookings b ON b.activity_id = a.activity_id
         WHERE a.status = 'Active' AND a.scheduled_at >= NOW()
           AND a.scheduled_at < DATE_ADD(NOW(), INTERVAL 7 DAY)
         GROUP BY a.activity_id
         ORDER BY a.scheduled_at
         LIMIT 6`
    );
    const [arrivalCount] = await db.query(
        "SELECT COUNT(*) AS total FROM room_reservations WHERE reservation_status IN ('Pending', 'Confirmed') AND check_in >= CURRENT_DATE"
    );
    const [fullCount] = await db.query(
        `SELECT COUNT(*) AS total FROM (
            SELECT a.activity_id
            FROM activities a
            LEFT JOIN tour_bookings b ON b.activity_id = a.activity_id AND b.booking_status = 'Confirmed'
            WHERE a.status = 'Active' AND a.scheduled_at >= NOW()
              AND a.scheduled_at < DATE_ADD(NOW(), INTERVAL 7 DAY)
            GROUP BY a.activity_id, a.capacity
            HAVING COALESCE(SUM(b.participants), 0) >= a.capacity
        ) full_activities`
    );
    return {
        metrics: {
            totalRooms: Number(roomCounts[0].total || 0),
            availableRooms: Number(roomCounts[0].available || 0),
            reservedRooms: Number(roomCounts[0].reserved || 0),
            maintenanceRooms: Number(roomCounts[0].maintenance || 0),
            upcomingArrivals: Number(arrivalCount[0].total || 0),
            activitiesThisWeek: activityRows.length,
            fullActivities: Number(fullCount[0].total || 0)
        },
        arrivals,
        capacity: activityRows.map(function (item) {
            return { id: item.id, name: item.name, capacity: Number(item.capacity), booked: Number(item.booked) };
        })
    };
}

async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (!path.startsWith('/api/')) return send(res, 404, { error: { message: 'Route not found.' } });

    if (path === '/api/health' && req.method === 'GET') {
        try {
            await db.query('SELECT 1');
            return send(res, 200, { status: 'OK', application: 'VolcanoReserve API' });
        } catch (error) {
            console.error('Database health check failed:', error.message);
            return send(res, 503, { error: { message: 'Database is currently unavailable.' } });
        }
    }

    const isLogin = path === '/api/login' && req.method === 'POST';
    const session = isLogin ? null : await requireSession(req);

    if (path === '/api/login' && req.method === 'POST') {
        const data = await readJson(req);
        const username = text(data.username, 'Username', 80, false);
        const password = String(data.password == null ? '' : data.password);
        const [users] = await db.execute(
            'SELECT user_id, username, role, password_hash FROM staff_users WHERE username = ?',
            [username]
        );
        if (!users.length || !(await verifyPassword(password, users[0].password_hash))) {
            throw new HttpError(401, 'Incorrect username or password.');
        }
        return send(res, 200, { user: { username: users[0].username, role: users[0].role } }, {
            'Set-Cookie': await createSession(users[0].user_id, req)
        });
    }

    if (path === '/api/session' && req.method === 'GET') {
        return send(res, 200, { user: { username: session.user.username, role: session.user.role } });
    }

    if (path === '/api/logout' && req.method === 'POST') {
        await db.execute('DELETE FROM staff_sessions WHERE token_hash = ?', [hashToken(session.token)]);
        return send(res, 200, { ok: true }, {
            'Set-Cookie': 'volcano_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'
        });
    }

    if (path === '/api/dashboard' && req.method === 'GET') {
        return send(res, 200, await dashboard());
    }

    if (path === '/api/rooms' && req.method === 'GET') {
        return send(res, 200, await listRooms());
    }
    if (path === '/api/rooms' && req.method === 'POST') {
        const room = roomInput(await readJson(req));
        const [result] = await db.execute(
            'INSERT INTO rooms (room_number, room_type, price_per_night, status) VALUES (?, ?, ?, ?)',
            [room.number, room.type, room.rate, room.status]
        );
        return send(res, 201, { id: result.insertId });
    }
    let match = path.match(/^\/api\/rooms\/(\d+)$/);
    if (match && req.method === 'PUT') {
        const id = positiveId(match[1], 'Room ID');
        const room = roomInput(await readJson(req));
        const [result] = await db.execute(
            'UPDATE rooms SET room_number = ?, room_type = ?, price_per_night = ?, status = ? WHERE room_id = ?',
            [room.number, room.type, room.rate, room.status, id]
        );
        if (!result.affectedRows) throw new HttpError(404, 'Room not found.');
        return send(res, 200, { ok: true });
    }

    if (path === '/api/reservations' && req.method === 'GET') {
        return send(res, 200, await listReservations());
    }
    if (path === '/api/reservations' && req.method === 'POST') {
        const data = await readJson(req);
        const guest = guestFields(data);
        const roomId = positiveId(data.roomId, 'Room');
        const checkIn = validDate(data.checkIn, 'Check-in');
        const checkOut = validDate(data.checkOut, 'Check-out');
        const source = oneOf(data.source, ['Phone', 'WhatsApp', 'Email', 'Walk-in'], 'Booking source');
        const status = oneOf(data.status, ['Pending', 'Confirmed'], 'Reservation status');
        if (checkOut <= checkIn) throw new HttpError(400, 'Check-out must be after check-in.');
        const result = await transaction(async function (connection) {
            const [rooms] = await connection.execute('SELECT status FROM rooms WHERE room_id = ? FOR UPDATE', [roomId]);
            if (!rooms.length) throw new HttpError(404, 'Room not found.');
            if (rooms[0].status !== 'Available') throw new HttpError(409, 'This room is under maintenance.');
            const [conflicts] = await connection.execute(
                "SELECT reservation_id FROM room_reservations WHERE room_id = ? AND reservation_status IN ('Pending', 'Confirmed') AND check_in < ? AND check_out > ? LIMIT 1",
                [roomId, checkOut, checkIn]
            );
            if (conflicts.length) throw new HttpError(409, 'This room is already booked for those dates.');
            const guestId = await saveGuest(connection, guest);
            const [inserted] = await connection.execute(
                'INSERT INTO room_reservations (guest_id, room_id, check_in, check_out, reservation_status, booking_source) VALUES (?, ?, ?, ?, ?, ?)',
                [guestId, roomId, checkIn, checkOut, status, source]
            );
            return inserted.insertId;
        });
        return send(res, 201, { id: result });
    }
    match = path.match(/^\/api\/reservations\/(\d+)$/);
    if (match && req.method === 'PUT') {
        const id = positiveId(match[1], 'Reservation ID');
        const data = await readJson(req);
        const guest = guestFields(data);
        const roomId = positiveId(data.roomId, 'Room');
        const checkIn = validDate(data.checkIn, 'Check-in');
        const checkOut = validDate(data.checkOut, 'Check-out');
        const source = oneOf(data.source, ['Phone', 'WhatsApp', 'Email', 'Walk-in'], 'Booking source');
        const status = oneOf(data.status, ['Pending', 'Confirmed'], 'Reservation status');
        if (checkOut <= checkIn) throw new HttpError(400, 'Check-out must be after check-in.');
        await transaction(async function (connection) {
            const [records] = await connection.execute(
                'SELECT guest_id FROM room_reservations WHERE reservation_id = ? FOR UPDATE',
                [id]
            );
            if (!records.length) throw new HttpError(404, 'Reservation not found.');
            const [rooms] = await connection.execute('SELECT status FROM rooms WHERE room_id = ? FOR UPDATE', [roomId]);
            if (!rooms.length) throw new HttpError(404, 'Room not found.');
            if (rooms[0].status !== 'Available') throw new HttpError(409, 'This room is under maintenance.');
            const [conflicts] = await connection.execute(
                "SELECT reservation_id FROM room_reservations WHERE room_id = ? AND reservation_id <> ? AND reservation_status IN ('Pending', 'Confirmed') AND check_in < ? AND check_out > ? LIMIT 1",
                [roomId, id, checkOut, checkIn]
            );
            if (conflicts.length) throw new HttpError(409, 'This room is already booked for those dates.');
            const guestId = await saveGuest(connection, guest, records[0].guest_id);
            await connection.execute(
                'UPDATE room_reservations SET guest_id = ?, room_id = ?, check_in = ?, check_out = ?, reservation_status = ?, booking_source = ? WHERE reservation_id = ?',
                [guestId, roomId, checkIn, checkOut, status, source, id]
            );
        });
        return send(res, 200, { ok: true });
    }
    match = path.match(/^\/api\/reservations\/(\d+)\/cancel$/);
    if (match && req.method === 'PATCH') {
        const [result] = await db.execute(
            "UPDATE room_reservations SET reservation_status = 'Cancelled' WHERE reservation_id = ? AND reservation_status <> 'Cancelled'",
            [positiveId(match[1], 'Reservation ID')]
        );
        if (!result.affectedRows) throw new HttpError(404, 'Active reservation not found.');
        return send(res, 200, { ok: true });
    }

    if (path === '/api/activities' && req.method === 'GET') {
        return send(res, 200, await listActivities());
    }
    if (path === '/api/activities' && req.method === 'POST') {
        const data = await readJson(req);
        const name = text(data.name, 'Activity name', 150, false);
        const description = text(data.description, 'Description', 65535, true);
        const scheduledAt = validDateTime(data.scheduledAt, 'Scheduled date and time');
        const capacity = numberValue(data.capacity, 'Capacity', true, 1);
        const price = numberValue(data.price, 'Price per person', false, 0);
        const status = oneOf(data.status, ['Active', 'Cancelled'], 'Activity status');
        const [result] = await db.execute(
            'INSERT INTO activities (activity_name, description, scheduled_at, capacity, price_per_person, status) VALUES (?, ?, ?, ?, ?, ?)',
            [name, description, scheduledAt, capacity, price, status]
        );
        return send(res, 201, { id: result.insertId });
    }
    match = path.match(/^\/api\/activities\/(\d+)$/);
    if (match && req.method === 'PUT') {
        const id = positiveId(match[1], 'Activity ID');
        const data = await readJson(req);
        const name = text(data.name, 'Activity name', 150, false);
        const description = text(data.description, 'Description', 65535, true);
        const scheduledAt = validDateTime(data.scheduledAt, 'Scheduled date and time');
        const capacity = numberValue(data.capacity, 'Capacity', true, 1);
        const price = numberValue(data.price, 'Price per person', false, 0);
        const status = oneOf(data.status, ['Active', 'Cancelled'], 'Activity status');
        await transaction(async function (connection) {
            const [activities] = await connection.execute(
                'SELECT activity_id FROM activities WHERE activity_id = ? FOR UPDATE',
                [id]
            );
            if (!activities.length) throw new HttpError(404, 'Activity not found.');
            const [bookings] = await connection.execute(
                "SELECT COALESCE(SUM(participants), 0) AS booked FROM tour_bookings WHERE activity_id = ? AND booking_status = 'Confirmed'",
                [id]
            );
            if (capacity < Number(bookings[0].booked)) {
                throw new HttpError(409, 'Capacity cannot be lower than the number of confirmed participants.');
            }
            await connection.execute(
                'UPDATE activities SET activity_name = ?, description = ?, scheduled_at = ?, capacity = ?, price_per_person = ?, status = ? WHERE activity_id = ?',
                [name, description, scheduledAt, capacity, price, status, id]
            );
        });
        return send(res, 200, { ok: true });
    }

    if (path === '/api/tour-bookings' && req.method === 'GET') {
        return send(res, 200, await listTourBookings());
    }
    if (path === '/api/tour-bookings' && req.method === 'POST') {
        const data = await readJson(req);
        const guest = guestFields(data);
        const activityId = positiveId(data.activityId, 'Activity');
        const participants = numberValue(data.participants, 'Participants', true, 1);
        const source = oneOf(data.source, ['Phone', 'WhatsApp', 'Email', 'Walk-in'], 'Booking source');
        const result = await transaction(async function (connection) {
            const [activities] = await connection.execute(
                'SELECT capacity, status FROM activities WHERE activity_id = ? FOR UPDATE',
                [activityId]
            );
            if (!activities.length) throw new HttpError(404, 'Activity not found.');
            if (activities[0].status !== 'Active') throw new HttpError(409, 'This activity is cancelled.');
            const [bookings] = await connection.execute(
                "SELECT COALESCE(SUM(participants), 0) AS booked FROM tour_bookings WHERE activity_id = ? AND booking_status = 'Confirmed'",
                [activityId]
            );
            if (Number(bookings[0].booked) + participants > Number(activities[0].capacity)) {
                throw new HttpError(409, 'There are not enough places remaining for this booking.');
            }
            const guestId = await saveGuest(connection, guest);
            const [inserted] = await connection.execute(
                'INSERT INTO tour_bookings (guest_id, activity_id, participants, booking_status, booking_source) VALUES (?, ?, ?, ?, ?)',
                [guestId, activityId, participants, 'Confirmed', source]
            );
            return inserted.insertId;
        });
        return send(res, 201, { id: result });
    }
    match = path.match(/^\/api\/tour-bookings\/(\d+)\/cancel$/);
    if (match && req.method === 'PATCH') {
        const [result] = await db.execute(
            "UPDATE tour_bookings SET booking_status = 'Cancelled' WHERE booking_id = ? AND booking_status <> 'Cancelled'",
            [positiveId(match[1], 'Booking ID')]
        );
        if (!result.affectedRows) throw new HttpError(404, 'Active tour booking not found.');
        return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: { message: 'Route not found.' } });
}

const server = http.createServer(function (req, res) {
    handle(req, res).catch(function (error) {
        if (error instanceof HttpError) {
            return send(res, error.status, { error: { message: error.message } });
        }
        if (error && error.code === 'ER_DUP_ENTRY') {
            return send(res, 409, { error: { message: 'That record already exists.' } });
        }
        if (error && (error.code === 'ER_NO_REFERENCED_ROW_2' || error.code === 'ER_ROW_IS_REFERENCED_2')) {
            return send(res, 409, { error: { message: 'This record is still in use by another booking.' } });
        }
        console.error('API request failed:', error && error.message ? error.message : error);
        return send(res, 503, { error: { message: 'The request could not be completed. Check the database connection and try again.' } });
    });
});

async function start() {
    await db.query('SELECT 1');
    await bootstrapUsers();
    server.listen(PORT, '0.0.0.0', function () {
        console.log('VolcanoReserve API running on port ' + PORT);
    });
}

start().catch(function (error) {
    console.error('API startup failed:', error.message);
    process.exitCode = 1;
});

function shutdown() {
    server.close(function () {
        db.end().finally(function () { process.exit(0); });
    });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
