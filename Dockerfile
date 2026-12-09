# ==============================================================================
# Multi-stage Production Dockerfile for Enterprise AI Knowledge Platform
# Target: Minimum image size (<150MB) and hardened non-root security execution
# ==============================================================================

# STAGE 0: Rust native wheel builder (chỉ chạy lúc build image, không vào runtime)
FROM python:3.12-slim AS rust-builder

WORKDIR /rust_build

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    build-essential \
    && rm -rf /var/lib/apt/lists/* \
    && curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal \
    && pip install --no-cache-dir "maturin>=1.7,<2.0"

ENV PATH=/root/.cargo/bin:$PATH

COPY backend/rust_core /rust_build/rust_core
RUN cd /rust_build/rust_core && maturin build --release --out /wheels

# STAGE 1: Python dependency builder stage
FROM python:3.12-slim AS builder

WORKDIR /build

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    gcc \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
COPY --from=rust-builder /wheels /wheels
RUN pip install --no-cache-dir --user -r requirements.txt && \
    pip install --no-cache-dir --user /wheels/*.whl

# STAGE 2: Minimal Runtime stage
FROM python:3.12-slim AS runtime

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Tạo người dùng không đặc quyền (Non-root user)
RUN groupadd -g 1001 appgroup && \
    useradd -u 1001 -g appgroup -s /bin/bash -m appuser

# Sao chép các gói Python đã cài đặt từ builder
COPY --from=builder /root/.local /home/appuser/.local

# Sao chép mã nguồn ứng dụng
COPY --chown=appuser:appgroup backend /app/backend
COPY --chown=appuser:appgroup scripts/docker_entrypoint.sh /app/scripts/docker_entrypoint.sh
# Công cụ bảo trì dữ liệu chat (export RAGAS + prune retention) chạy trong container.
COPY --chown=appuser:appgroup scripts/export_ragas_dataset.py /app/scripts/export_ragas_dataset.py
COPY --chown=appuser:appgroup scripts/prune_chat_history.py /app/scripts/prune_chat_history.py
COPY --chown=appuser:appgroup scripts/prune_chat_attachments.py /app/scripts/prune_chat_attachments.py

# Tạo thư mục lưu trữ index vector FAISS với quyền ghi (và bỏ source rust_core khỏi runtime)
RUN rm -rf /app/backend/rust_core && \
    mkdir -p /app/backend/storage/indexes && \
    chmod +x /app/scripts/docker_entrypoint.sh && \
    chown -R appuser:appgroup /app/backend/storage

USER appuser

ENV PATH=/home/appuser/.local/bin:$PATH \
    PYTHONPATH=/app/backend \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

EXPOSE 8000

# Entrypoint chạy migrations trước, sau đó FastAPI với duy nhất 1 worker bất đồng bộ
CMD ["/app/scripts/docker_entrypoint.sh"]
