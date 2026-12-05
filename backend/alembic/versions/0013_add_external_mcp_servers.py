"""0013_add_external_mcp_servers

Tạo bảng `external_mcp_servers` cho phép user/tenant gắn link các MCP Server ngoài
kèm mã hóa token AES-256-GCM và bật PostgreSQL `FORCE ROW LEVEL SECURITY`.

Revision ID: 0013_ext_mcp_servers (<= 32 ký tự theo giới hạn alembic_version.version_num)
Revises: 0012_rls_external_db
Create Date: 2026-12-05 21:20:00
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0013_ext_mcp_servers"
down_revision: Union[str, None] = "0012_rls_external_db"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _current_tenant_uuid() -> str:
    return "NULLIF(current_setting('app.current_tenant', true), '')::uuid"


def _is_bypass() -> str:
    return "COALESCE(current_setting('app.rls_bypass', true), 'false') = 'true'"


def upgrade() -> None:
    op.create_table(
        "external_mcp_servers",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "tenant_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "created_by",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("server_url", sa.String(500), nullable=False),
        sa.Column("encrypted_auth_token", sa.Text(), nullable=True),
        sa.Column("encryption_salt", sa.String(64), nullable=True),
        sa.Column("auth_masked", sa.String(40), server_default="none", nullable=False),
        sa.Column("uses_tenant_secret", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("description", sa.String(300), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "name", name="uq_tenant_ext_mcp_name"),
    )
    op.create_index("ix_external_mcp_servers_tenant_id", "external_mcp_servers", ["tenant_id"])

    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TABLE external_mcp_servers ENABLE ROW LEVEL SECURITY;")
        op.execute("ALTER TABLE external_mcp_servers FORCE ROW LEVEL SECURITY;")
        op.execute(
            f"""
            CREATE POLICY tenant_isolation_policy ON external_mcp_servers
            USING ({_is_bypass()} OR tenant_id = {_current_tenant_uuid()})
            WITH CHECK ({_is_bypass()} OR tenant_id = {_current_tenant_uuid()});
            """
        )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("DROP POLICY IF EXISTS tenant_isolation_policy ON external_mcp_servers;")
        op.execute("ALTER TABLE external_mcp_servers NO FORCE ROW LEVEL SECURITY;")
        op.execute("ALTER TABLE external_mcp_servers DISABLE ROW LEVEL SECURITY;")

    op.drop_index("ix_external_mcp_servers_tenant_id", table_name="external_mcp_servers")
    op.drop_table("external_mcp_servers")
