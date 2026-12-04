#!/bin/bash

BACKUP_FILE="$1"
DB_NAME="volcanoreserve"

if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
    echo "Usage: $0 /path/to/backup.sql"
    exit 1
fi

echo "Restoring database: $DB_NAME"

if mysql -u root -p "$DB_NAME" < "$BACKUP_FILE"; then
    echo "Database restoration completed."
else
    echo "ERROR: Database restoration failed."
    exit 1
fi
