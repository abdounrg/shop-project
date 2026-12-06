.PHONY: up down status audit test-all demo reset logs

up:
	docker compose up -d --build

down:
	docker compose down

status:
	node scripts/shopctl.mjs status

audit:
	node scripts/shopctl.mjs audit

test-all:
	node scripts/tests/run-all.mjs

demo:
	bash scripts/demo.sh

reset:
	docker compose down -v --remove-orphans
	docker compose up -d --build

logs:
	docker compose logs -f --tail=80
