import type { Summary } from './meta-days';
export type Revenue = {
  currency_code: string | null;
  orders: number;
  gross: string | null;
  refunds: string | null;
  oldest_check: string | null;
};
export type Spend = {
  amount: number;
  currency: string;
  revision: string;
  recorded_at: string;
};
export type Report = {
  spend: Spend | null;
  meta?: Summary & { checked: string | null };
  rows: Revenue[];
  connected: boolean;
};
export function validCost(amount: unknown, currency: unknown) {
  if (
    typeof amount !== 'string' ||
    typeof currency !== 'string' ||
    !/^([A-Z]{3})$/.test(currency) ||
    !/^\d{1,12}(\.\d{1,3})?$/.test(amount)
  )
    return false;
  if (!Intl.supportedValuesOf('currency').includes(currency)) return false;
  const digits =
    new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  return (amount.split('.')[1]?.length ?? 0) <= digits;
}
export function calculate(report: Report, delivered: number, replied: number) {
  const spend = report.spend ?? report.meta?.spend;
  const cost = spend?.amount;
  const pending = report.rows
    .filter((r) => !r.currency_code)
    .reduce((a, b) => a + b.orders, 0);
  const groups = report.rows
    .filter((r) => r.currency_code)
    .map((r) => {
      const net =
        (Math.round(Number(r.gross) * 1000) -
          Math.round(Number(r.refunds) * 1000)) /
        1000;
      const same = spend?.currency === r.currency_code;
      return {
        ...r,
        net,
        ratio: same && cost && !pending ? net / cost : null,
        perOrder:
          same && cost != null && r.orders && !pending ? cost / r.orders : null,
      };
    });
  return {
    pending,
    groups,
    perDelivery: cost != null && delivered > 0 ? cost / delivered : null,
    perReply: cost != null && replied > 0 ? cost / replied : null,
  };
}
export function returnsCsv(
  report: Report,
  days: number,
  delivered: number,
  replied: number
) {
  const { pending, groups, perDelivery, perReply } = calculate(
    report,
    delivered,
    replied
  );
  const fixed = (v: number | null) => (v == null ? '' : v.toFixed(4));
  return [
    'Window days,Spend currency,Spend,Cost per delivery,Cost per reply,Unverified orders,Order currency,Verified orders,Gross,Refunds,Net,Revenue multiple,Cost per verified order,Oldest payment check,Spend source,URL clicks,Quick reply clicks,Cost per URL click using Meta spend',
    ...(groups.length ? groups : [null]).map((g) =>
      [
        days,
        report.spend?.currency ?? report.meta?.spend?.currency,
        report.spend?.amount ?? report.meta?.spend?.amount,
        fixed(perDelivery),
        fixed(perReply),
        pending,
        g?.currency_code,
        g?.orders,
        g?.gross,
        g?.refunds,
        g?.net,
        fixed(g?.ratio ?? null),
        fixed(g?.perOrder ?? null),
        g?.oldest_check,
        report.spend ? 'Manual' : report.meta?.spend ? 'Meta' : 'Unavailable',
        report.meta?.url,
        report.meta?.quick,
        fixed(report.meta?.perClick ?? null),
      ].join(',')
    ),
  ].join('\r\n');
}
