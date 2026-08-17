from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}

engine = create_engine(settings.database_url, connect_args=connect_args, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    from . import models  # noqa: F401  (register mappers)

    Base.metadata.create_all(bind=engine)
    _sync_missing_columns()


def _sync_missing_columns() -> None:
    """Add any model columns/tables that are missing from an already-existing
    database file.

    `Base.metadata.create_all()` above only creates tables that don't exist
    yet — it never alters a table that's already on disk, even if the
    SQLAlchemy model has since gained new columns. Because this project
    intentionally keeps reusing the same `cyberpulse.db` file across rounds
    of changes (per the "use the existing database" requirement) rather than
    recreating it, every column added after that file's first run needs a
    real migration step, or the request that touches it 500s with
    "no such column: ...".

    This is what broke GitHub connect (users.github_token /
    github_connected / github_username didn't exist on an older db file)
    and instructor analytics (submissions.question_times, users.last_active,
    and — for genuinely old installs — the whole user_sessions/oauth_states
    tables) even though the code reading/writing them was otherwise correct.

    Added columns are created nullable (regardless of the model's own
    `nullable=False`) since there is no way to retroactively invent a real
    value for existing rows; every read path in this codebase already
    treats a missing/NULL value as "no data yet" (e.g. `sub.question_times
    or []`, `if not user.github_connected`), so this doesn't change
    behavior for pre-existing rows beyond making the column queryable at
    all. New rows always populate every column explicitly via the ORM.
    """
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())

    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue  # brand-new table — create_all() above already created it
            existing_columns = {col["name"] for col in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in existing_columns:
                    continue
                col_type = column.type.compile(dialect=engine.dialect)
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {col_type}'))
