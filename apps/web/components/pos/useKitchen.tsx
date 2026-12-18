import { BUSINESS_TYPES } from '@pos-dz/shared';
import { businessLabels } from '../../lib/business';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SaleLine } from '@pos-dz/shared';

import { describe, queueTicket, signature as fingerprint } from '../../lib/service';
import type { OfflineDB, KitchenOrder } from '../../lib/db/offline-db';

function browserPrint(ticket: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  document.body.appendChild(frame);
  try {
    const body = frame.contentDocument!.body;
    body.style.cssText = 'font:bold 15pt sans-serif;white-space:pre-wrap;unicode-bidi:plaintext;overflow-wrap:anywhere';
    body.textContent = ticket;
    frame.contentWindow!.print();
  } finally {
    setTimeout(() => frame.remove(), 60000);
  }
}

export function useKitchen(scope: string, ar: boolean, cashier: string, lines: SaleLine[], db: OfflineDB | null) {
  const labels = businessLabels(ar);
  const modes = BUSINESS_TYPES.map(type => labels[type]);
  const [draft, setOrder] = useState<KitchenOrder>({ mode: '0', label: '' });
  const [printer, setPrinter] = useState('');
  const [printers, setPrinters] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const order = useMemo(() => ({ ...draft, scope }), [draft, scope]);
  const enabled = order.mode !== '0';
  const desktop = typeof window !== 'undefined' && !!window.posBridge?.printKitchen;
  const refresh = () => window.posBridge?.kitchenPrinters?.().then(setPrinters).catch(() => setPrinters([]));
  useEffect(() => {
    if (!scope) return;
    setOrder({ mode: localStorage.getItem(scope) || '0', label: '' });
    setPrinter(localStorage.getItem(scope + ':printer') || '');
    refresh();
  }, [scope]);

  function restore(saved?: KitchenOrder) {
    setOrder(saved ?? { mode: localStorage.getItem(scope) || '0', label: '' });
    setError(false);
  }
  useEffect(() => {
    if (!lines.length && order.id) restore();
  }, [lines.length, order.id]);

  const signature = fingerprint(order,lines);
  const sent = signature === order.sent;
  async function send(number?: string) {
    if (!enabled || sent || !lines.length || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    const id = order.id || number || Date.now().toString(36).toUpperCase();
    const ticket = [
      order.sent ? (ar ? 'تعديل • يحل محل الطلب السابق' : 'MODIFICATION • REMPLACE LE BON PRÉCÉDENT') : '',
      modes[Number(order.mode)] + ' #' + id, describe(order,ar),
      new Date().toLocaleString(ar ? 'ar-DZ' : 'fr-DZ'), cashier,
      '——————', ...lines.map(l => l.quantity + ' × ' + (ar && l.name.ar || l.name.fr) + (l.variantSku ? ' · ' + l.variantSku : '')),
    ].filter(Boolean).join('\n');
    try {
      if (db) await queueTicket(db, scope, { id, text: ticket, stage: 0, signature, time: Date.now() });
      if (desktop && printer) await window.posBridge!.printKitchen!(printer, ticket);
      else {
        browserPrint(ticket);
        if (!window.confirm(ar ? 'هل طُبعت تذكرة المطبخ؟' : 'Le bon de préparation a-t-il été imprimé ?')) throw new Error();
      }
      setOrder(prev => ({ ...prev, id, sent: signature }));
    } catch {
      setOrder(prev => ({ ...prev, id }));
      setError(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const selector = <select aria-label={ar ? 'النشاط' : 'Mode de vente'} value={order.mode}
    disabled={busy || !!order.sent} className="min-h-11 rounded-lg border border-brand-200 bg-brand-50 px-3 font-semibold text-brand-800"
    onChange={e => {
      localStorage.setItem(scope, e.target.value);
      restore({ mode: e.target.value, label: '' });
    }}>
    {modes.map((name,i) => <option key={i} value={i}>{name}</option>)}
  </select>;
  const controls = enabled && <div className="flex shrink-0 flex-wrap gap-2 border-t bg-white p-2 text-sm print:hidden">
    {!error && <input className="min-w-0 flex-1 rounded-lg border px-2" maxLength={100} value={order.label}
      placeholder={ar ? 'الطاولة أو الاسم' : 'Table ou prénom'} onChange={e => setOrder({...order,label:e.target.value})}/>}
    {desktop && <select aria-label={ar ? 'طابعة المطبخ' : 'Imprimante cuisine'} className="min-h-10 max-w-[48%] rounded-lg border px-1"
      onFocus={refresh} value={printer} onChange={e => {
        setPrinter(e.target.value);
        localStorage.setItem(scope + ':printer', e.target.value);
      }}>
      <option value="">{ar ? 'اختيار الطابعة' : 'Choisir à l’impression'}</option>
      {printer && !printers.includes(printer) && <option value={printer}>⚠ {printer}</option>}
      {printers.map(p => <option key={p}>{p}</option>)}
    </select>}
    {error && <p role="alert" className="w-full text-red-700">{ar ? 'تعذر طبع الطلب' : 'Bon non confirmé. Vérifiez l’imprimante.'}</p>}
    <button className="min-h-10 flex-auto rounded-lg bg-brand-700 px-3 font-semibold text-white disabled:opacity-60"
      disabled={!lines.length || busy || sent} onClick={() => void send()}>
      {busy ? '…' : sent ? '✓ #' + order.id : error ? (ar ? 'إعادة المحاولة' : 'Réessayer') :
        order.sent ? (ar ? 'إرسال التعديل' : 'Envoyer la modification') :
        order.mode === '2' ? (ar ? 'إرسال للمقهى' : 'Envoyer au bar') : (ar ? 'إرسال للمطبخ' : 'Envoyer en cuisine')}
    </button>
  </div>;
  return { scope, enabled, selector, controls, order, restore, send, busy, error, sent };
}
