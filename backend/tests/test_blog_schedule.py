"""
Tests des règles pures de la publication programmée du blog (services/blog_schedule.py, migration 090).

Lancement :
    cd backend && python -m unittest discover -s tests -v
"""
import os
import unittest
from datetime import datetime, timezone

os.environ.setdefault("SUPABASE_URL", "https://test.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "test")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test")
os.environ.setdefault("STRIPE_SECRET_KEY", "sk_test")
os.environ.setdefault("STRIPE_WEBHOOK_SECRET", "whsec_test")
os.environ.setdefault("RESEND_API_KEY", "test")
os.environ.setdefault("EMAIL_FROM", "test@klientys.co")
os.environ.setdefault("SECRET_KEY", "test-secret")

from app.services.blog_schedule import ScheduleError, paris_date, parse_schedule  # noqa: E402

NOW = datetime(2026, 12, 22, 20, 0, tzinfo=timezone.utc)


class ParseScheduleTest(unittest.TestCase):
    def test_naive_time_is_paris_time(self):
        # Hiver : Paris = UTC+1 ; été : UTC+2.
        self.assertEqual(parse_schedule("2026-12-24T08:30", NOW), datetime(2026, 12, 24, 7, 30, tzinfo=timezone.utc))
        self.assertEqual(parse_schedule("2027-07-01T08:30", NOW), datetime(2027, 7, 1, 6, 30, tzinfo=timezone.utc))

    def test_explicit_offset_is_kept(self):
        self.assertEqual(parse_schedule("2026-12-24T07:30:00Z", NOW), datetime(2026, 12, 24, 7, 30, tzinfo=timezone.utc))
        self.assertEqual(parse_schedule("2026-12-24T09:30:00+02:00", NOW),
                         datetime(2026, 12, 24, 7, 30, tzinfo=timezone.utc))

    def test_missing_or_unreadable(self):
        for value in (None, "", "   ", "demain matin", "2026-13-40T99:00"):
            with self.assertRaises(ScheduleError):
                parse_schedule(value, NOW)

    def test_past_time_is_refused(self):
        with self.assertRaises(ScheduleError):
            parse_schedule("2026-12-22T18:00:00Z", NOW)

    def test_a_few_seconds_late_is_accepted(self):
        self.assertEqual(parse_schedule("2026-12-22T19:59:30Z", NOW),
                         datetime(2026, 12, 22, 19, 59, 30, tzinfo=timezone.utc))

    def test_unchanged_past_time_is_kept(self):
        # Article programmé, réenregistré après son échéance : l'heure enregistrée est gardée.
        when = parse_schedule("2026-12-22T18:00:00Z", NOW, current="2026-12-22T18:00:00+00:00")
        self.assertEqual(when, datetime(2026, 12, 22, 18, 0, tzinfo=timezone.utc))
        with self.assertRaises(ScheduleError):
            parse_schedule("2026-12-22T17:00:00Z", NOW, current="2026-12-22T18:00:00+00:00")


class ParisDateTest(unittest.TestCase):
    def test_date_follows_paris(self):
        # 23 h 30 UTC le 24 = 0 h 30 à Paris le 25.
        self.assertEqual(paris_date(datetime(2026, 12, 24, 23, 30, tzinfo=timezone.utc)), "2026-12-25")
        self.assertEqual(paris_date(datetime(2026, 12, 24, 22, 30, tzinfo=timezone.utc)), "2026-12-24")


if __name__ == "__main__":
    unittest.main()
