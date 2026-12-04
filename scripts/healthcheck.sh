#!/bin/bash

echo "=================================="
echo " VOLCANOR­ESERVE HEALTH CHECK"
echo "=================================="

echo "Checking application services..."

check_port() {
    SERVICE=$1
    PORT=$2

    if timeout 3 bash -c "echo > /dev/tcp/127.0.0.1/$PORT" 2>/dev/null; then
        echo "PASS: $SERVICE is responding on port $PORT"
    else
        echo "WARNING: $SERVICE is not responding on port $PORT"
    fi
}

check_port "Nginx" 80
check_port "Node.js" 3000
check_port "MySQL" 3306

echo "Health check completed."
