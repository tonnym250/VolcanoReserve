#!/bin/bash

BACKUP_DIR="/opt/volcanoreserve/backups"
DB_NAME="volcanoreserve"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")

mkdir -p "$BACKUP_DIR"

echo "Starting database backup..."

if mysqldump -u root -p "$DB_NAME" > "$BACKUP_DIR/${DB_NAME}_${TIMESTAMP}.sql"; then
    echo "Backup completed successfully."
    echo "File: $BACKUP_DIR/${DB_NAME}_${TIMESTAMP}.sql"
else
    echo "ERROR: Database backup failed."
    rm -f "$BACKUP_DIR/${DB_NAME}_${TIMESTAMP}.sql"
    exit 1
fi
