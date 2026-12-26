#!/bin/sh
# Sichert die Datenbank beim Start und danach einmal am Tag. Mit "once" nur jetzt.
umask 077
save() {
  file="/sicherungen/infradesk-$(date +%Y-%m-%d-%H%M).dump"
  # Erst fertig schreiben, dann umbenennen: Eine halbe Sicherung sieht nie wie eine ganze aus
  if pg_dump --format=custom --file="$file.teil" && pg_restore --list "$file.teil" >/dev/null; then
    mv "$file.teil" "$file"
    echo "Gesichert: $file"
    find /sicherungen -name 'infradesk-*.dump' -mtime "+$KEEP_DAYS" -delete
  else
    rm -f "$file.teil"
    echo "FEHLER: Die Sicherung ist fehlgeschlagen." >&2
    return 1
  fi
}
[ "$1" = once ] && { save; exit; }
trap 'exit 0' TERM INT
while true; do
  save
  sleep 86400 &
  wait $!
done
