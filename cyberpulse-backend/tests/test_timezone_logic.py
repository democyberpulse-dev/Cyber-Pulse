"""
Logic-level test for the "My Activity" timestamp bug fix.

Same constraint as tests/test_github_oauth_logic.py: this sandbox has no
network access, so SQLAlchemy can't be installed and models.UTCDateTime
can't be imported and exercised against a real engine. This test instead
re-implements process_bind_param/process_result_value EXACTLY as written
in models.py::UTCDateTime, and proves the failure mode it fixes end to end
using the real values pulled from the project's own cyberpulse.db.

The bug: every DateTime column in models.py was a plain SQLAlchemy
`DateTime` (no timezone=True). SQLite has no real timezone-aware column
type, so `utcnow()` (a tz-aware UTC datetime) went in, but a *naive*
datetime came back out on every read — confirmed below against the
project's own on-disk rows (e.g. "2026-08-17 07:38:10.707681", no offset).
Pydantic then serialized that naive value with no 'Z'/offset suffix, and a
browser's `new Date(...)` treats an offset-less ISO string as *local*
time — silently reinterpreting a UTC instant as if it were already Jordan
time, which is why every absolute time AND every relative "Xm/Xh ago" time
(both derived from the same misparsed instant) came out wrong by exactly
the UTC offset.

Run with: python3 -m unittest tests.test_timezone_logic -v
"""
import datetime as dt
import unittest

UTC = dt.timezone.utc
AMMAN = dt.timezone(dt.timedelta(hours=3))  # Asia/Amman has no DST since 2022


def process_bind_param(value: dt.datetime | None) -> dt.datetime | None:
    """Verbatim logic from models.py::UTCDateTime.process_bind_param."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


def process_result_value(value: dt.datetime | None) -> dt.datetime | None:
    """Verbatim logic from models.py::UTCDateTime.process_result_value."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


class TestUTCDateTimeRoundTrip(unittest.TestCase):
    def test_naive_utcnow_style_value_round_trips_to_aware_utc(self):
        # What utcnow() actually produces (tz-aware UTC).
        original = dt.datetime(2026, 8, 17, 7, 38, 10, 707681, tzinfo=UTC)
        stored = process_bind_param(original)
        self.assertIsNone(stored.tzinfo, "must store naive on disk (SQLite has no tz column)")
        self.assertEqual(stored, original.replace(tzinfo=None))

        loaded = process_result_value(stored)
        self.assertEqual(loaded.tzinfo, UTC)
        self.assertEqual(loaded, original)

    def test_existing_pre_fix_rows_are_correctly_reinterpreted_as_utc(self):
        # Real row pulled from the project's own cyberpulse.db (user_sessions.login_at),
        # written before this fix by the old plain-DateTime column.
        raw_from_disk = dt.datetime.fromisoformat("2026-08-17 07:38:10.707681")
        self.assertIsNone(raw_from_disk.tzinfo, "sanity check: this is what the old bug produced")

        loaded = process_result_value(raw_from_disk)
        self.assertEqual(loaded.tzinfo, UTC)

        jordan_local = loaded.astimezone(AMMAN)
        self.assertEqual(jordan_local.isoformat(), "2026-08-17T10:38:10.707681+03:00")

    def test_old_bug_reproduction_naive_iso_string_misparsed_as_local(self):
        # This is what the FRONTEND was doing before the fix: `new Date(iso)`
        # on an offset-less string is parsed as *local* time by JS. If the
        # viewer's device is set to Asia/Amman, that means "07:38:10 UTC"
        # got displayed back as "07:38:10" instead of the true local
        # "10:38:10" — exactly a 3-hour discrepancy, matching the report.
        naive_iso_no_offset = "2026-08-17T07:38:10.707681"  # what pydantic emitted for a naive datetime
        misparsed_as_if_already_local = dt.datetime.fromisoformat(naive_iso_no_offset).replace(tzinfo=AMMAN)
        true_utc_instant = dt.datetime(2026, 8, 17, 7, 38, 10, 707681, tzinfo=UTC)
        true_jordan_display = true_utc_instant.astimezone(AMMAN)

        self.assertNotEqual(misparsed_as_if_already_local, true_jordan_display)
        diff = true_jordan_display - misparsed_as_if_already_local
        self.assertEqual(diff, dt.timedelta(hours=3), "old bug was off by exactly the UTC offset")

    def test_fixed_output_has_explicit_offset_so_it_cannot_be_misparsed(self):
        # After the fix, pydantic serializes the tz-aware value with an
        # explicit offset — any ISO parser (JS included) resolves this to
        # the one true instant, regardless of the viewer's local timezone.
        aware = process_result_value(dt.datetime.fromisoformat("2026-08-17 07:38:10.707681"))
        serialized = aware.isoformat()
        self.assertTrue(serialized.endswith("+00:00"), serialized)


class TestInstructorActiveWindowComparison(unittest.TestCase):
    """Guards against the aware/naive TypeError the UTCDateTime switch would
    otherwise introduce in routers/instructor.py::overview."""

    def test_cutoff_and_last_active_are_both_aware_and_comparable(self):
        now = dt.datetime(2026, 8, 17, 8, 0, 0, tzinfo=UTC)
        cutoff = now - dt.timedelta(minutes=15)  # mirrors the fixed instructor.py line
        last_active = process_result_value(dt.datetime.fromisoformat("2026-08-17 07:55:00"))
        # Must not raise TypeError: can't compare offset-naive and offset-aware datetimes
        self.assertTrue(last_active >= cutoff)


if __name__ == "__main__":
    unittest.main()
