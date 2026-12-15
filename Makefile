# MTG Scanner -- local workflows. The JavaScript app (browser + server) lives
# in app/ as one pnpm package; training/ is the Python side.
#
#   make install        pnpm install in app/
#   make dev            Vite (5173, hot reload) + API server (3000) together
#   make build          Compile the frontend into app/dist
#   make start          Build, then serve app + API from one Node process on :3000
#   make check          Typecheck + lint + unit tests with the coverage floor
#   make coverage       Unit tests under coverage, compared with app/baselines/coverage.json
#   make integ          Integration tests on the real server and Chromium (app/integ/README.md)
#   make perf           Performance check against the saved baseline (UPDATE=1 saves a new one)
#   make ui             Screenshot check against this machine's references (UPDATE=1 saves them anew)
#   make parity         Compare Node embeddings with the Python-built index
#   make docker-build   Build the container image
#   make docker-run     Run the image with DATA_DIR mounted at /data
#   make docker-export  Build the image and save it as bundle/mtg-scanner-image-<date>.tgz
#   make bundle         Pack DATA_DIR's index + models into bundle/mtg-scanner-data-<date>.tar.gz
#   make unbundle       Unpack a bundle into DATA_DIR: make unbundle BUNDLE=path/to/file.tar.gz
#
# DATA_DIR must contain index/card_index.faiss, index/card_metadata.parquet,
# models/siglip2-base.onnx and models/card-detector.onnx (see docs/phase5-interface.md).

DATA_DIR ?= $(CURDIR)/data
# Commands run inside app/, so make relative paths absolute first.
override DATA_DIR := $(abspath $(DATA_DIR))
PORT ?= 3000
IMAGE_TAG ?= mtg-scanner:local
APP := app

REQUIRED := index/card_index.faiss index/card_metadata.parquet models/siglip2-base.onnx models/card-detector.onnx

# glibc's malloc: its mmap threshold fixed at its own default, so that what the model's loading frees is given
# back to the system, about 0.3 GB (docs/phase5-interface.md, Experiment 10). glibc reads it as the process
# starts, so the server's own code cannot set it; it is set where the server is started for use: here (start,
# dev) and in the Dockerfile.
TUNABLES := GLIBC_TUNABLES=glibc.malloc.mmap_threshold=131072

BUNDLE_DIR := bundle

.PHONY: help install dev dev-server dev-web build start test typecheck lint check coverage integ perf ui parity check-data docker-build docker-run docker-export compose-up compose-down bundle unbundle

help:
	@sed -n '2,20p' Makefile | sed 's/^# \{0,1\}//'

install:
	cd $(APP) && pnpm install

dev:
	cd $(APP) && $(TUNABLES) DATA_DIR="$(DATA_DIR)" PORT=$(PORT) pnpm dev

dev-server:
	cd $(APP) && $(TUNABLES) DATA_DIR="$(DATA_DIR)" PORT=$(PORT) pnpm dev:server

dev-web:
	cd $(APP) && pnpm dev:web

build:
	cd $(APP) && pnpm build

start: build
	cd $(APP) && $(TUNABLES) DATA_DIR="$(DATA_DIR)" PORT=$(PORT) pnpm start

test:
	cd $(APP) && pnpm test

typecheck:
	cd $(APP) && pnpm typecheck

lint:
	cd $(APP) && pnpm lint

# The coverage run executes every unit test, so it stands in for `test` here.
check: typecheck lint coverage

coverage:
	cd $(APP) && pnpm coverage

# Integration tests (Phase 6, category 2), not part of `check`: the real server on scratch data
# directories that link DATA_DIR's index and models, and the interface in the installed Chromium.
# Builds what it needs outside app/dist. Only some files: make integ INTEG="server/x.test.ts web/y.spec.ts"
CHROMIUM ?= $(shell command -v chromium-browser)
integ: check-data
	@test -x "$(CHROMIUM)" || { echo "integ: Chromium not found; set CHROMIUM=/path/to/chromium"; exit 1; }
	cd $(APP) && DATA_DIR="$(DATA_DIR)" CHROMIUM="$(CHROMIUM)" node integ/run.ts $(INTEG)

# Performance check (Phase 6, category 3), not part of `check`. UPDATE=1 saves a new baseline.
# Manual: app/integ/perf/README.md.
perf: check-data
	@test -x "$(CHROMIUM)" || { echo "perf: Chromium not found; set CHROMIUM=/path/to/chromium"; exit 1; }
	cd $(APP) && DATA_DIR="$(DATA_DIR)" CHROMIUM="$(CHROMIUM)" UPDATE="$(UPDATE)" node integ/perf/run.ts

# Screenshot check (Phase 6, category 4), not part of `check` nor `integ`. The first run on a Chromium
# saves the references; UPDATE=1 saves them anew. Manual: app/integ/ui/README.md.
ui: check-data
	@test -x "$(CHROMIUM)" || { echo "ui: Chromium not found; set CHROMIUM=/path/to/chromium"; exit 1; }
	cd $(APP) && DATA_DIR="$(DATA_DIR)" CHROMIUM="$(CHROMIUM)" UPDATE="$(UPDATE)" node integ/ui/run.ts

parity:
	cd $(APP) && DATA_DIR="$(DATA_DIR)" pnpm parity

check-data:
	@for f in $(REQUIRED); do \
		test -f "$(DATA_DIR)/$$f" || { echo "missing: $(DATA_DIR)/$$f"; exit 1; }; \
	done; echo "$(DATA_DIR) has all required files."

docker-build:
	docker build -t $(IMAGE_TAG) .

docker-run: check-data
	docker run --rm -it -p $(PORT):3000 -v "$(DATA_DIR)":/data --name mtg-scanner $(IMAGE_TAG)

# The image as one file, for a machine that has Docker but not this repository: built, saved with its tag
# (`docker save`) and gzipped. There: docker load -i <file>, then run it as docker-run does.
docker-export: docker-build
	@mkdir -p $(BUNDLE_DIR)
	@out="$(BUNDLE_DIR)/mtg-scanner-image-$$(date -u +%Y%m%d)"; \
	docker save -o "$$out.tar" $(IMAGE_TAG) && gzip -c "$$out.tar" > "$$out.tgz" && rm "$$out.tar" && \
	ls -lh "$$out.tgz"

compose-up: check-data
	DATA_DIR="$(DATA_DIR)" PORT=$(PORT) docker compose up --build

compose-down:
	docker compose down

# One .tar.gz of the four provisioned files, so another machine can skip the
# training pipeline. About 540 MB; too large for git, share it as a release
# asset or a plain download.
bundle: check-data
	@mkdir -p $(BUNDLE_DIR)
	@name="mtg-scanner-data-$$(date -u +%Y%m%d)"; \
	tar -C "$(DATA_DIR)" --owner=0 --group=0 --numeric-owner -czf "$(BUNDLE_DIR)/$$name.tar.gz" $(REQUIRED); \
	ls -lh "$(BUNDLE_DIR)/$$name.tar.gz"

unbundle:
	@test -n "$(BUNDLE)" || { echo "usage: make unbundle BUNDLE=path/to/mtg-scanner-data-*.tar.gz [DATA_DIR=...]"; exit 1; }
	@mkdir -p "$(DATA_DIR)"
	tar -C "$(DATA_DIR)" -xzf "$(BUNDLE)"
	@$(MAKE) --no-print-directory check-data
