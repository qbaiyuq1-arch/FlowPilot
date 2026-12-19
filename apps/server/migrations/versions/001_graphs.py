"""Store drafts and immutable run snapshots separately."""

from alembic import op

revision = "001"
down_revision = None


def upgrade():
    op.execute("""CREATE TABLE workflows (
        id VARCHAR PRIMARY KEY, name VARCHAR NOT NULL, graph JSONB NOT NULL,
        revision INTEGER NOT NULL, updated TIMESTAMPTZ NOT NULL DEFAULT now()
    )""")
    op.execute("""CREATE TABLE runs (
        id VARCHAR PRIMARY KEY, flow VARCHAR NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL, snapshot JSONB NOT NULL, status VARCHAR NOT NULL,
        started TIMESTAMPTZ NOT NULL DEFAULT now(), ms INTEGER
    )""")
    op.create_index("ix_runs_flow", "runs", ["flow"])
    op.execute("""CREATE TABLE steps (
        run VARCHAR REFERENCES runs(id) ON DELETE CASCADE, position INTEGER,
        node VARCHAR NOT NULL, status VARCHAR NOT NULL, ms INTEGER,
        result JSONB, error VARCHAR, PRIMARY KEY (run, position)
    )""")


def downgrade():
    for table in ("steps", "runs", "workflows"):
        op.drop_table(table)
