import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import (
    Column,
    DateTime,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
db = create_engine(os.environ["DATABASE_URL"], pool_pre_ping=True, hide_parameters=True)
metadata = MetaData()
flows = Table(
    "workflows",
    metadata,
    Column("id", String, primary_key=True),
    Column("name", String, nullable=False),
    Column("graph", JSONB, nullable=False),
    Column("revision", Integer, nullable=False),
    Column("updated", DateTime(timezone=True), server_default=func.now(), nullable=False),
)
runs = Table(
    "runs",
    metadata,
    Column("id", String, primary_key=True),
    Column("flow", ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("revision", Integer, nullable=False),
    Column("snapshot", JSONB, nullable=False),
    Column("source", String, nullable=False, server_default="manual"),
    Column("status", String, nullable=False),
    Column("started", DateTime(timezone=True), server_default=func.now(), nullable=False),
    Column("ms", Integer),
)
steps = Table(
    "steps",
    metadata,
    Column("run", ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True),
    Column("position", Integer, primary_key=True),
    Column("node", String, nullable=False),
    Column("status", String, nullable=False),
    Column("ms", Integer),
    Column("result", JSONB),
    Column("input", JSONB),
    Column("branch", String),
    Column("attempts", Integer),
    Column("error", String),
)

providers = Table(
    "providers",
    metadata,
    Column("id", String, primary_key=True),
    Column("name", String, nullable=False),
    Column("base", String, nullable=False),
    Column("ciphertext", String),
)

releases = Table(
    "releases",
    metadata,
    Column("flow", ForeignKey("workflows.id", ondelete="CASCADE"), primary_key=True),
    Column("id", String, nullable=False),
    Column("revision", Integer, nullable=False),
    Column("snapshot", JSONB, nullable=False),
    Column("cron", String),
    Column("zone", String, nullable=False),
    Column("next_due", DateTime(timezone=True), index=True),
    Column("missed", DateTime(timezone=True)),
    Column("hook_hash", String),
    Column("published", DateTime(timezone=True), server_default=func.now(), nullable=False),
)
