NODE_TS := node --experimental-strip-types --no-warnings=ExperimentalWarning

.PHONY: up down status audit test-all demo typecheck reset logs

up:
	docker compose up -d --build

down:
	docker compose down

status:
	$(NODE_TS) scripts/shopctl.ts status

audit:
	$(NODE_TS) scripts/shopctl.ts audit

test-all:
	$(NODE_TS) scripts/tests/run-all.ts

demo:
	bash scripts/demo.sh

typecheck:
	npm --prefix backend/api run typecheck
	npm --prefix scripts run typecheck

reset:
	docker compose down -v --remove-orphans
	docker compose up -d --build

logs:
	docker compose logs -f --tail=80
