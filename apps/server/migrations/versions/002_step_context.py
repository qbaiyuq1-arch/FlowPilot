"""Persist resolved DAG inputs, chosen IF branch and HTTP attempts."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "002"
down_revision = "001"


def upgrade():
    op.add_column("steps", sa.Column("input", JSONB()))
    op.add_column("steps", sa.Column("branch", sa.String()))
    op.add_column("steps", sa.Column("attempts", sa.Integer()))


def downgrade():
    for name in ("attempts", "branch", "input"):
        op.drop_column("steps", name)
