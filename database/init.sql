CREATE DATABASE IF NOT EXISTS volcanoreserve;
USE volcanoreserve;

CREATE TABLE IF NOT EXISTS guests (
  guest_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(40) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (guest_id),
  INDEX idx_guests_name (full_name),
  INDEX idx_guests_email (email),
  INDEX idx_guests_phone (phone)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS rooms (
  room_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_number VARCHAR(20) NOT NULL,
  room_type VARCHAR(80) NOT NULL,
  price_per_night DECIMAL(10,2) UNSIGNED NOT NULL,
  status ENUM('Available', 'Maintenance') NOT NULL DEFAULT 'Available',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (room_id),
  UNIQUE KEY uq_rooms_number (room_number)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS activities (
  activity_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  activity_name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  scheduled_at DATETIME NOT NULL,
  capacity INT UNSIGNED NOT NULL,
  price_per_person DECIMAL(10,2) UNSIGNED NOT NULL,
  status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (activity_id),
  INDEX idx_activities_schedule (scheduled_at, status),
  CHECK (capacity > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS staff_users (
  user_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(80) NOT NULL,
  password_hash VARCHAR(200) NOT NULL,
  role ENUM('Admin', 'Staff') NOT NULL DEFAULT 'Staff',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_staff_username (username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (token_hash),
  INDEX idx_sessions_expiry (expires_at),
  CONSTRAINT fk_sessions_staff FOREIGN KEY (user_id)
    REFERENCES staff_users (user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS room_reservations (
  reservation_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guest_id INT UNSIGNED NOT NULL,
  room_id INT UNSIGNED NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  reservation_status ENUM('Pending', 'Confirmed', 'Checked out', 'Cancelled') NOT NULL DEFAULT 'Confirmed',
  booking_source ENUM('Phone', 'WhatsApp', 'Email', 'Walk-in') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reservation_id),
  INDEX idx_reservations_room_dates (room_id, check_in, check_out, reservation_status),
  INDEX idx_reservations_guest (guest_id),
  INDEX idx_reservations_status_dates (reservation_status, check_in),
  CONSTRAINT fk_reservations_guest FOREIGN KEY (guest_id)
    REFERENCES guests (guest_id),
  CONSTRAINT fk_reservations_room FOREIGN KEY (room_id)
    REFERENCES rooms (room_id),
  CHECK (check_out > check_in)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tour_bookings (
  booking_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guest_id INT UNSIGNED NOT NULL,
  activity_id INT UNSIGNED NOT NULL,
  participants INT UNSIGNED NOT NULL,
  booking_status ENUM('Confirmed', 'Cancelled') NOT NULL DEFAULT 'Confirmed',
  booking_source ENUM('Phone', 'WhatsApp', 'Email', 'Walk-in') NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (booking_id),
  INDEX idx_tour_activity_status (activity_id, booking_status),
  INDEX idx_tour_guest (guest_id),
  CONSTRAINT fk_tour_guest FOREIGN KEY (guest_id)
    REFERENCES guests (guest_id),
  CONSTRAINT fk_tour_activity FOREIGN KEY (activity_id)
    REFERENCES activities (activity_id),
  CHECK (participants > 0)
) ENGINE=InnoDB;
