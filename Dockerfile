# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend
WORKDIR /frontend-build

ENV CI=true \
    pnpm_config_store_dir=/pnpm/store

ARG NPM_REGISTRY=""
RUN if [ -n "${NPM_REGISTRY}" ]; then npm config set registry "${NPM_REGISTRY}"; fi && \
    npm install -g pnpm@11.0.1 && \
    if [ -n "${NPM_REGISTRY}" ]; then pnpm config set registry "${NPM_REGISTRY}"; fi

COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./web/
WORKDIR /frontend-build/web
RUN --mount=type=cache,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY web/ ./
RUN pnpm release

FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine AS backend
WORKDIR /backend-build

ARG GOPROXY=""
ENV GOPROXY=${GOPROXY:-https://proxy.golang.org,direct}

RUN apk add --no-cache git ca-certificates

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY . .
RUN rm -rf ./server/frontend/dist
COPY --from=frontend /frontend-build/server/frontend/dist ./server/frontend/dist

ARG TARGETOS TARGETARCH VERSION="" COMMIT=unknown
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    set -eu; \
    BUILD_VERSION="${VERSION:-}"; \
    if [ -z "${BUILD_VERSION}" ]; then \
      DAY="$(date -u +%d)"; \
      BUILD_VERSION="$(date -u +%y.%m).${DAY#0}-dev.0000000"; \
    fi; \
    CGO_ENABLED=0 GOOS="${TARGETOS:-linux}" GOARCH="${TARGETARCH:-}" \
    go build \
      -trimpath \
      -ldflags="-s -w -X github.com/usememos/memos/internal/version.Version=${BUILD_VERSION} -X github.com/usememos/memos/internal/version.Commit=${COMMIT:-unknown} -extldflags '-static'" \
      -tags netgo,osusergo \
      -o memos \
      ./cmd/memos

FROM alpine:3.21 AS monolithic

RUN apk add --no-cache tzdata ca-certificates su-exec && \
    addgroup -g 10001 -S nonroot && \
    adduser -u 10001 -S -G nonroot -h /var/opt/memos nonroot && \
    mkdir -p /var/opt/memos /usr/local/memos && \
    chown -R nonroot:nonroot /var/opt/memos

COPY --from=backend /backend-build/memos /usr/local/memos/memos
COPY --from=backend --chmod=755 /backend-build/scripts/entrypoint.sh /usr/local/memos/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/memos/entrypoint.sh && chmod 755 /usr/local/memos/entrypoint.sh

USER root
WORKDIR /var/opt/memos
VOLUME /var/opt/memos

ENV TZ="UTC" \
    MEMOS_PORT="5230"

EXPOSE 5230

ENTRYPOINT ["/usr/local/memos/entrypoint.sh", "/usr/local/memos/memos"]
