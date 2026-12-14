# MTG Scanner -- single-process container.
#
#   /app/server   API + static file server (Node, TypeScript run natively)
#   /app/dist     built frontend, served by the same process
#   /data         volume: SQLite, scan photos, and the provisioned index/models
#
# Only port 3000 is exposed. Provision /data first (see docs/phase5-interface.md).

# pnpm for the build stages, from pnpm's own image (Node ships no Corepack since 25). Its version
# is app/package.json's packageManager pin: pnpm switches to the pinned one if the two differ.
FROM node:26-slim AS pnpm
COPY --from=ghcr.io/pnpm/pnpm:12 /opt/pnpm /opt/pnpm
RUN for bin in pnpm pn pnpx pnx; do ln -s "/opt/pnpm/$bin" "/usr/local/bin/$bin"; done

# Stage 1: compile the frontend (installs web/ and its build tooling).
FROM pnpm AS build
WORKDIR /app
COPY app/package.json app/pnpm-lock.yaml app/pnpm-workspace.yaml ./
COPY app/web/package.json web/
COPY app/server/package.json server/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
	pnpm install --frozen-lockfile --filter web
COPY app/ ./
RUN pnpm build

# Stage 2: the server's runtime dependencies, nothing else.
FROM pnpm AS prod-deps
WORKDIR /app
COPY app/package.json app/pnpm-lock.yaml app/pnpm-workspace.yaml ./
COPY app/web/package.json web/
COPY app/server/package.json server/
# `pnpm deploy` writes the server project plus only its own dependencies to
# /out (the hoisted workspace install would include web's packages too).
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
	pnpm --filter server deploy --prod --legacy /out
# onnxruntime-node ships prebuilt binaries for every OS/CPU (darwin, win32,
# linux x64 + arm64). This image uses exactly one platform directory; drop the rest.
RUN cd /out && ARCH="$(node -p process.arch)" \
	&& for base in $(find node_modules -type d -path '*/onnxruntime-node/bin/napi-v6'); do \
		for os in "$base"/*; do for arch in "$os"/*; do \
			[ "$arch" = "$base/linux/$ARCH" ] || rm -rf "$arch"; \
		done; done; \
	done

# Stage 3: runtime. Distroless: Node 26 and the libraries it needs, no shell and no package
# manager; the image's entrypoint is node.
FROM gcr.io/distroless/nodejs26-debian13 AS runtime
LABEL org.opencontainers.image.title="MTG Scanner"
WORKDIR /app
COPY app/package.json ./
COPY --from=prod-deps /out/node_modules ./node_modules
COPY app/server ./server
COPY app/shared ./shared
COPY --from=build /app/dist ./dist
# ORT_DISABLE_TELEMETRY: the server sets it itself (identify.ts, find.ts); here too, so that it holds
# whatever is run in this image. GLIBC_TUNABLES: glibc's mmap threshold fixed at its own default, so
# that what the model's loading frees is given back, about 0.3 GB (docs/phase5-interface.md,
# Experiment 10); glibc reads it as the process starts, so the server's code cannot set it.
ENV NODE_ENV=production \
	DATA_DIR=/data \
	WEB_DIST=/app/dist \
	HOST=0.0.0.0 \
	PORT=3000 \
	ORT_DISABLE_TELEMETRY=1 \
	GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072
VOLUME ["/data"]
EXPOSE 3000
# The uid and gid of the official image's node user, which the data folder's files have had.
USER 1000:1000
CMD ["server/src/index.ts"]
