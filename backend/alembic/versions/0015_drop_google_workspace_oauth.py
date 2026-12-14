"""0015_drop_google_workspace_oauth

Gỡ bỏ bảng và cột của tính năng Google Workspace OAuth2 (từ `3.1.0`) khi quay
lại hành vi ổn định của nhánh `3.0.x` (`v3.1.1`), giúp VPS đã chạy `0014` nâng cấp
Alembic mượt mà qua `alembic upgrade head` mà không lỗi mất revision.

Revision ID: 0015_drop_google_oauth (<= 32 ký tự theo giới hạn alembic_version.version_num)
Revises: 0014_google_workspace_oauth
Create Date: 2026-12-14 16:30:00
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0015_drop_google_oauth"
down_revision: Union[str, None] = "0014_google_workspace_oauth"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _current_tenant_uuid() -> str:
    return "NULLIF(current_setting('app.current_tenant', true), '')::uuid"


def _current_user_uuid() -> str:
    return "NULLIF(current_setting('app.current_user', true), '')::uuid"


def _is_bypass() -> str:
    return "current_setting('app.rls_bypass', true) = 'on'"


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "user_google_connections" in existing_tables:
        if bind.dialect.name == "postgresql":
            op.execute("DROP POLICY IF EXISTS rls_user_google_connections ON user_google_connections;")
            op.execute("ALTER TABLE user_google_connections NO FORCE ROW LEVEL SECURITY;")
            op.execute("ALTER TABLE user_google_connections DISABLE ROW LEVEL SECURITY;")
        op.drop_table("user_google_connections")

    if "tenant_google_oauth_configs" in existing_tables:
        if bind.dialect.name == "postgresql":
            op.execute("DROP POLICY IF EXISTS rls_tenant_google_oauth_configs ON tenant_google_oauth_configs;")
            op.execute("ALTER TABLE tenant_google_oauth_configs NO FORCE ROW LEVEL SECURITY;")
            op.execute("ALTER TABLE tenant_google_oauth_configs DISABLE ROW LEVEL SECURITY;")
        op.drop_table("tenant_google_oauth_configs")

    if "chat_turns" in existing_tables:
        chat_turn_cols = {col["name"] for col in inspector.get_columns("chat_turns")}
        if "is_private_context" in chat_turn_cols:
            op.drop_column("chat_turns", "is_private_context")


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if "tenant_google_oauth_configs" not in existing_tables:
        op.create_table(
            "tenant_google_oauth_configs",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.Uuid(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("is_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
            sa.Column("allow_write_tools", sa.Boolean(), server_default=sa.text("true"), nullable=False),
            sa.Column("client_id", sa.String(255), nullable=True),
            sa.Column("encrypted_client_secret", sa.Text(), nullable=True),
            sa.Column("encryption_salt", sa.String(64), nullable=True),
            sa.Column("client_secret_masked", sa.String(40), nullable=True),
            sa.Column("allowed_domain", sa.String(120), nullable=True),
            sa.Column(
                "updated_by",
                sa.Uuid(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.UniqueConstraint("tenant_id", name="uq_tenant_google_oauth_tenant"),
        )
        op.create_index("ix_tenant_google_oauth_configs_tenant_id", "tenant_google_oauth_configs", ["tenant_id"])

    if "user_google_connections" not in existing_tables:
        op.create_table(
            "user_google_connections",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "tenant_id",
                sa.Uuid(as_uuid=True),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                sa.Uuid(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("google_sub", sa.String(128), nullable=False),
            sa.Column("google_email", sa.String(255), nullable=False),
            sa.Column("google_name", sa.String(255), nullable=True),
            sa.Column("granted_scopes", sa.JSON(), nullable=False),
            sa.Column("encrypted_access_token", sa.Text(), nullable=True),
            sa.Column("encrypted_refresh_token", sa.Text(), nullable=False),
            sa.Column("encryption_salt", sa.String(64), nullable=False),
            sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_refreshed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("oauth_app_source", sa.String(20), server_default="platform", nullable=False),
            sa.Column("last_error", sa.String(300), nullable=True),
            sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.UniqueConstraint("tenant_id", "user_id", name="uq_user_google_tenant_user"),
        )
        op.create_index("ix_user_google_connections_tenant_id", "user_google_connections", ["tenant_id"])
        op.create_index("ix_user_google_connections_user_id", "user_google_connections", ["user_id"])
        op.create_index(
            "ix_user_google_tenant_user_active",
            "user_google_connections",
            ["tenant_id", "user_id", "is_active"],
        )

    if "chat_turns" in existing_tables:
        chat_turn_cols = {col["name"] for col in inspector.get_columns("chat_turns")}
        if "is_private_context" not in chat_turn_cols:
            op.add_column(
                "chat_turns",
                sa.Column("is_private_context", sa.Boolean(), nullable=False, server_default=sa.false()),
            )

    if bind.dialect.name == "postgresql":
        op.execute("ALTER TABLE tenant_google_oauth_configs ENABLE ROW LEVEL SECURITY;")
        op.execute("ALTER TABLE tenant_google_oauth_configs FORCE ROW LEVEL SECURITY;")
        op.execute("DROP POLICY IF EXISTS rls_tenant_google_oauth_configs ON tenant_google_oauth_configs;")
        op.execute(
            f"""
            CREATE POLICY rls_tenant_google_oauth_configs ON tenant_google_oauth_configs
            USING ({_is_bypass()} OR tenant_id = {_current_tenant_uuid()})
            WITH CHECK ({_is_bypass()} OR tenant_id = {_current_tenant_uuid()});
            """
        )

        op.execute("ALTER TABLE user_google_connections ENABLE ROW LEVEL SECURITY;")
        op.execute("ALTER TABLE user_google_connections FORCE ROW LEVEL SECURITY;")
        op.execute("DROP POLICY IF EXISTS rls_user_google_connections ON user_google_connections;")
        op.execute(
            f"""
            CREATE POLICY rls_user_google_connections ON user_google_connections
            USING ({_is_bypass()} OR (tenant_id = {_current_tenant_uuid()} AND user_id = {_current_user_uuid()}))
            WITH CHECK ({_is_bypass()} OR (tenant_id = {_current_tenant_uuid()} AND user_id = {_current_user_uuid()}));
            """
        )
