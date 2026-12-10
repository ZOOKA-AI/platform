#!/usr/bin/env python3
"""Read-only analytics for the ZOOKA-AI admin dashboard.

The dashboard itself reads the database live. This worker exists for the parts a
request must not do: 30/90-day aggregates, period-over-period deltas and anomaly
flags, produced on a schedule and kept as an artifact.

Source of truth is the same endpoint the platform backup uses
(GET /api/admin/backup with x-backup-token), which returns raw JSON. Nothing is
written to the database and no message text is read: counts, dates, statuses.

Usage:
  python3 scripts/admin_analytics.py --out state/admin_analytics.json
  python3 scripts/admin_analytics.py --from-file /tmp/backup.json --out /tmp/a.json
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import os
import statistics
import sys
import urllib.request

BACKUP_URL = "https://zooka-ai.com/api/admin/backup"


def load_backup(path: str | None) -> dict:
    if path:
        with open(path, "rb") as handle:
            return json.load(handle)

    token = os.environ.get("ZOOKA_BACKUP_TOKEN", "")
    if not token:
        raise SystemExit("no backup token: set ZOOKA_BACKUP_TOKEN or pass --from-file")

    request = urllib.request.Request(BACKUP_URL, headers={"x-backup-token": token})
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


# The owner's own addresses come from the environment, never from this public repository.
OWNER_ACCOUNTS = {
    value.strip().lower()
    for value in os.environ.get("ADMIN_INTERNAL_EMAILS", "").split(",")
    if "@" in value
}


def classify(email: str) -> str:
    value = (email or "").lower()
    if value.startswith("guest-") or "@" not in value:
        return "guest"
    if value.endswith("@zooka-ai.com") or "+" in value or value in OWNER_ACCOUNTS:
        return "internal"
    return "real"


def day_of(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return value[:10]


def series(rows: list[dict], field: str, days: int) -> dict[str, int]:
    cutoff = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
    counts: collections.Counter[str] = collections.Counter()
    for row in rows:
        day = day_of(row.get(field))
        if day and day >= cutoff:
            counts[day] += 1
    return dict(sorted(counts.items()))


def delta(current: int, previous: int) -> float | None:
    if previous == 0:
        return None if current else 0.0
    return round((current - previous) / previous * 100, 1)


def split_windows(counts: dict[str, int], days: int) -> tuple[int, int]:
    ordered = list(counts.items())
    current = sum(value for _, value in ordered[-days:])
    previous = sum(value for _, value in ordered[-2 * days : -days])
    return current, previous


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--from-file")
    parser.add_argument("--out", default="state/admin_analytics.json")
    parser.add_argument("--days", type=int, default=30)
    args = parser.parse_args()

    payload = load_backup(args.from_file)
    tables = payload.get("tables") or payload
    users = tables.get("User") or []
    chats = tables.get("Chat") or []
    messages = tables.get("Message_v2") or []
    usage = tables.get("UsageEvent") or []
    executions = tables.get("AgentExecution") or []

    buckets = collections.Counter(classify(row.get("email", "")) for row in users)

    chat_series = series(chats, "createdAt", args.days)
    message_series = series(messages, "createdAt", args.days)
    usage_series = series(usage, "createdAt", args.days)
    failed_series = series([row for row in usage if row.get("event") == "chat_failed"], "createdAt", args.days)

    chat_now, chat_before = split_windows(chat_series, 7)
    msg_now, msg_before = split_windows(message_series, 7)
    use_now, use_before = split_windows(usage_series, 7)
    fail_now, fail_before = split_windows(failed_series, 7)

    event_mix = collections.Counter(row.get("event", "unknown") for row in usage)
    status_mix = collections.Counter(row.get("status", "unknown") for row in executions)

    daily_usage = [value for value in usage_series.values()]
    anomaly_threshold = None
    if len(daily_usage) >= 7:
        mean = statistics.fmean(daily_usage)
        stdev = statistics.pstdev(daily_usage) or 0.0
        anomaly_threshold = round(mean + 2 * stdev, 1)

    report = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": args.from_file or BACKUP_URL,
        "snapshotGeneratedAt": payload.get("generatedAt"),
        "rowCount": payload.get("rowCount"),
        "users": {
            "total_rows": len(users),
            "real": buckets.get("real", 0),
            "guest": buckets.get("guest", 0),
            "internal": buckets.get("internal", 0),
        },
        "totals": {
            "chats": len(chats),
            "messages": len(messages),
            "usage_events": len(usage),
            "agent_executions": len(executions),
        },
        "windows_7d": {
            "chats": {"current": chat_now, "previous": chat_before, "delta_pct": delta(chat_now, chat_before)},
            "messages": {"current": msg_now, "previous": msg_before, "delta_pct": delta(msg_now, msg_before)},
            "usage": {"current": use_now, "previous": use_before, "delta_pct": delta(use_now, use_before)},
            "failures": {"current": fail_now, "previous": fail_before, "delta_pct": delta(fail_now, fail_before)},
        },
        "series": {
            "chats": chat_series,
            "messages": message_series,
            "usage": usage_series,
            "failures": failed_series,
        },
        "event_mix": dict(event_mix.most_common(12)),
        "execution_status": dict(status_mix.most_common()),
        "anomaly": {
            "usage_mean": round(statistics.fmean(daily_usage), 1) if daily_usage else 0,
            "usage_spike_threshold": anomaly_threshold,
        },
        "unavailable": {
            "revenue": "no invoice table or amount column in production",
            "cost": "UsageEvent stores no per-event cost or token count",
        },
    }

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)

    w = report["windows_7d"]
    print(f"users real={report['users']['real']} guest={report['users']['guest']} internal={report['users']['internal']}")
    for key, value in w.items():
        print(f"{key}: {value['current']} vs {value['previous']} ({value['delta_pct']}%)")
    print(f"written: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
