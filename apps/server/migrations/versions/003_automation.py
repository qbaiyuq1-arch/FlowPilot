"""Effective publications, encrypted model connections and run origin."""

from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute("ALTER TABLE runs ADD COLUMN source VARCHAR NOT NULL DEFAULT 'manual'")
    op.execute("""CREATE TABLE providers (
        id VARCHAR PRIMARY KEY, name VARCHAR NOT NULL, base VARCHAR NOT NULL, ciphertext VARCHAR
    )""")
    op.execute("""CREATE TABLE releases (
        flow VARCHAR PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
        id VARCHAR NOT NULL, revision INTEGER NOT NULL, snapshot JSONB NOT NULL,
        cron VARCHAR, zone VARCHAR NOT NULL, next_due TIMESTAMPTZ, missed TIMESTAMPTZ,
        hook_hash VARCHAR, published TIMESTAMPTZ NOT NULL DEFAULT now()
    )""")
    op.create_index("ix_releases_next_due", "releases", ["next_due"])


def downgrade():
    op.drop_table("releases")
    op.drop_table("providers")
    op.drop_column("runs", "source")
