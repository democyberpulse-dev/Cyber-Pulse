"""
Logic-level test for the `_sync_missing_columns` migration step in
cyberpulse-backend/app/database.py.

Same constraint as tests/test_github_oauth_logic.py: this sandbox has no
network access, so SQLAlchemy/FastAPI can't be installed and the real
`_sync_missing_columns()` can't be imported and run directly. This test
instead proves the underlying mechanism — "ALTER TABLE ... ADD COLUMN" for
every column present in the model but missing from an existing table, added
as nullable — against a real sqlite3 database standing in for an old
`cyberpulse.db` file created before GitHub/instructor-analytics columns
existed.

This is exactly the bug that broke GitHub connect and instructor analytics
for anyone with a pre-existing database file: `Base.metadata.create_all()`
only creates missing TABLES, never adds columns to a table that's already
on disk, so `users.github_token`, `submissions.question_times`, etc. were
silently absent and every request touching them failed.

Run with: python3 -m unittest tests.test_schema_migration_logic -v
"""
import sqlite3
import unittest


def sync_missing_columns(conn: sqlite3.Connection, model_tables: dict[str, dict[str, str]]) -> None:
    """Mirrors database.py::_sync_missing_columns, minus the SQLAlchemy
    Inspector/engine plumbing (pure sqlite3 `PRAGMA table_info` instead)."""
    cur = conn.cursor()
    existing_tables = {
        row[0] for row in cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    for table_name, columns in model_tables.items():
        if table_name not in existing_tables:
            continue  # a real migration step assumes create_all() already made brand-new tables
        existing_columns = {row[1] for row in cur.execute(f"PRAGMA table_info({table_name})")}
        for col_name, col_type in columns.items():
            if col_name in existing_columns:
                continue
            cur.execute(f'ALTER TABLE "{table_name}" ADD COLUMN "{col_name}" {col_type}')
    conn.commit()


class TestSchemaMigrationLogic(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        # Simulate an OLD users table from before GitHub/session features
        # existed — only the original columns are present.
        self.conn.execute(
            """CREATE TABLE users (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                hashed_password TEXT,
                role TEXT NOT NULL
            )"""
        )
        self.conn.execute(
            "INSERT INTO users (id, name, email, hashed_password, role) VALUES "
            "(1, 'Alice', 'alice@example.com', 'hash', 'Student')"
        )
        self.conn.commit()

        # Simulate an OLD submissions table from before question_times existed.
        self.conn.execute(
            """CREATE TABLE submissions (
                id TEXT PRIMARY KEY,
                quiz_id TEXT NOT NULL,
                student_id TEXT NOT NULL,
                score INTEGER NOT NULL,
                total_points INTEGER NOT NULL
            )"""
        )
        self.conn.commit()

        # What the CURRENT models.py actually declares for these tables.
        self.model_tables = {
            "users": {
                "id": "INTEGER", "name": "TEXT", "email": "TEXT",
                "hashed_password": "TEXT", "role": "TEXT",
                "github_connected": "BOOLEAN", "github_username": "TEXT", "github_token": "TEXT",
                "last_active": "DATETIME",
            },
            "submissions": {
                "id": "TEXT", "quiz_id": "TEXT", "student_id": "TEXT",
                "score": "INTEGER", "total_points": "INTEGER",
                "question_times": "TEXT", "ai_detection_score": "FLOAT",
            },
            # A wholly-new table (e.g. user_sessions) — create_all() handles
            # this case already, so the migration step must skip it, not
            # try (and fail) to ALTER a table that doesn't exist at all.
            "user_sessions": {"id": "INTEGER", "user_id": "INTEGER", "login_at": "DATETIME"},
        }

    def test_missing_columns_are_added_to_existing_tables(self):
        sync_missing_columns(self.conn, self.model_tables)
        cols = {row[1] for row in self.conn.execute("PRAGMA table_info(users)")}
        self.assertIn("github_connected", cols)
        self.assertIn("github_token", cols)
        self.assertIn("github_username", cols)
        self.assertIn("last_active", cols)

        sub_cols = {row[1] for row in self.conn.execute("PRAGMA table_info(submissions)")}
        self.assertIn("question_times", sub_cols)
        self.assertIn("ai_detection_score", sub_cols)

    def test_new_table_that_does_not_exist_yet_is_skipped_not_errored(self):
        # Must not raise even though user_sessions was never created here —
        # a real run relies on create_all() to have made it already.
        sync_missing_columns(self.conn, self.model_tables)  # no exception

    def test_existing_row_is_preserved_and_new_column_reads_as_null(self):
        sync_missing_columns(self.conn, self.model_tables)
        row = self.conn.execute(
            "SELECT name, email, github_connected, github_token FROM users WHERE id = 1"
        ).fetchone()
        self.assertEqual(row[0], "Alice")
        self.assertEqual(row[1], "alice@example.com")
        self.assertIsNone(row[2], "pre-existing row has no value for a newly-added column")
        self.assertIsNone(row[3])

    def test_a_second_run_is_idempotent(self):
        sync_missing_columns(self.conn, self.model_tables)
        # Running it again (e.g. every app startup) must not try to
        # re-add a column that's already there (sqlite raises on that).
        sync_missing_columns(self.conn, self.model_tables)
        cols = [row[1] for row in self.conn.execute("PRAGMA table_info(users)")]
        self.assertEqual(len(cols), len(set(cols)), "no column should be duplicated across runs")

    def test_new_row_can_populate_the_newly_added_column(self):
        sync_missing_columns(self.conn, self.model_tables)
        self.conn.execute(
            "INSERT INTO users (id, name, email, role, github_connected, github_token) "
            "VALUES (2, 'Bob', 'bob@example.com', 'Student', 1, 'gh-token-abc')"
        )
        self.conn.commit()
        row = self.conn.execute(
            "SELECT github_connected, github_token FROM users WHERE id = 2"
        ).fetchone()
        self.assertEqual(row, (1, "gh-token-abc"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
