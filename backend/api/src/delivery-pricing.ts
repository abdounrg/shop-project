import type pg from 'pg';

interface DeliveryRateRow {
  fee_cents: number;
  delivery_fee_note: string;
}

export async function getDeliveryFeeQuote(
  client: pg.PoolClient,
  wilayaCode: string,
): Promise<{ delivery_fee_cents: number; delivery_fee_note: string } | null> {
  const result = await client.query<DeliveryRateRow>(
    `SELECT fee_cents, delivery_fee_note
     FROM delivery_rates
     WHERE wilaya_code = $1`,
    [wilayaCode],
  );
  const rate = result.rows[0];
  if (!rate) return null;
  return {
    delivery_fee_cents: Number(rate.fee_cents),
    delivery_fee_note: rate.delivery_fee_note,
  };
}
