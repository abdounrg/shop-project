import { config } from './config.js';

type LabelMap = Record<string, string | number>;

function labelKey(labels: LabelMap): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return '';
  return (
    '{' +
    entries
      .map(([k, v]) => `${k}="${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
      .join(',') +
    '}'
  );
}

class CounterMetric {
  readonly name: string;
  readonly help: string;
  private readonly values = new Map<string, number>();

  constructor(name: string, help: string) {
    this.name = name;
    this.help = help;
  }

  inc(labels: LabelMap = {}, delta = 1): void {
    const key = labelKey({ app: config.appId, ...labels });
    this.values.set(key, (this.values.get(key) ?? 0) + delta);
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    if (this.values.size === 0) {
      lines.push(`${this.name}{app="${config.appId}"} 0`);
    } else {
      for (const [k, v] of this.values.entries()) {
        lines.push(`${this.name}${k} ${v}`);
      }
    }
    return lines.join('\n');
  }
}

export const metrics = {
  httpRequests: new CounterMetric(
    'shop_http_requests_total',
    'Total HTTP requests processed by this stateless application server',
  ),
  dbRoutes: new CounterMetric(
    'shop_db_route_decisions_total',
    'Database read/write routing decisions including WAL LSN causal guard',
  ),
  checkoutOutcomes: new CounterMetric(
    'shop_checkout_outcomes_total',
    'Order placement transaction outcomes (confirmed, replayed, out_of_stock, conflict, read_only)',
  ),
  idempotentReplays: new CounterMetric(
    'shop_idempotent_replays_total',
    'Duplicate checkout requests safely replayed via Idempotency-Key',
  ),

  renderAll(extraGauges: string[]): string {
    return (
      [
        this.httpRequests.render(),
        this.dbRoutes.render(),
        this.checkoutOutcomes.render(),
        this.idempotentReplays.render(),
        ...extraGauges,
      ].join('\n\n') + '\n'
    );
  },
};
