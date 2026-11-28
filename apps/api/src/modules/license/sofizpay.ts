import { env } from '../../config/env';

// Mêmes endpoints que la webapp Lingolab (lib/sofizpay.js).
const CREATE_URL = 'https://www.sofizpay.com/make-cib-transaction/';
const CHECK_URL = 'https://www.sofizpay.com/cib-transaction-check/';

export type SofizResult<T> = ({ ok: true } & T) | { ok: false; code: 'not_configured' | 'gateway_error' | 'no_payment_url' | 'internal'; status: number };

export async function createSofizpayOrder(p: { amount: number; orderId: string; label: string; desktop?: boolean; name?: string; email?: string; phone?: string }): Promise<SofizResult<{ paymentUrl: string; cibOrderId?: string }>> {
  if (!env.sofizpayApiKey) return { ok: false, code: 'not_configured', status: 503 };
  try {
    const params = new URLSearchParams({
      account: env.sofizpayApiKey,
      amount: String(p.amount),
      full_name: p.name ?? '',
      phone: p.phone ?? '',
      email: p.email ?? '',
      return_url: `${env.webBaseUrl}${p.desktop ? '/landing' : `/admin/products?license_order=${encodeURIComponent(p.orderId)}`}`,
      memo: `${p.orderId} - ${p.label}`,
      redirect: 'no',
      ...(env.sofizpayWebhookUrl ? { webhook_url: env.sofizpayWebhookUrl } : {}),
      keep_return_url: 'True',
    });
    const res = await fetch(`${CREATE_URL}?${params}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
    const text = await res.text();
    if (!res.ok) {
      console.error(`[SofizPay] réponse HTTP ${res.status}`);
      return { ok: false, code: 'gateway_error', status: 502 };
    }
    let data: any = {};
    try { data = JSON.parse(text); } catch { /* réponse non JSON */ }
    const paymentUrl = data.payment_url || data.cib_response?.formUrl;
    if (typeof paymentUrl !== 'string' || !paymentUrl.startsWith('https://')) {
      console.error('[SofizPay] URL de paiement indisponible.');
      return { ok: false, code: 'no_payment_url', status: 502 };
    }
    return { ok: true, paymentUrl, cibOrderId: data.cib_transaction_id ? String(data.cib_transaction_id) : undefined };
  } catch (err) {
    console.error('[SofizPay] exception:', err);
    return { ok: false, code: 'internal', status: 500 };
  }
}

/** Interroge SofizPay : payé = orderStatus 2 et errorCode 0. */
export async function checkSofizpayPayment(cibOrderId: string): Promise<{ paid: boolean; amount?: number } | null> {
  try {
    const res = await fetch(`${CHECK_URL}?order_number=${encodeURIComponent(cibOrderId)}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => ({}));
    const amount = Number(data.Amount ?? data.amount ?? Number.NaN);
    return { paid: Number(data.orderStatus) === 2 && Number(data.errorCode) === 0 && data.destination_account === env.sofizpayApiKey, amount: Number.isFinite(amount) ? amount : undefined };
  } catch {
    return null;
  }
}
