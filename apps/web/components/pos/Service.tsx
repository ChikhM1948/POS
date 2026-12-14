import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { SaleLine } from '@pos-dz/shared';
import type { HeldCart, KitchenOrder, LocalProduct, OfflineDB } from '../../lib/db/offline-db';
import { services, describe, type Settings, type Ticket } from '../../lib/service';
import { useTranslation } from '../../lib/i18n/LanguageContext';
import { formatCurrency } from '../../lib/format';
import { MenuCode } from './MenuCode';
import styles from './Service.module.css';

type Props = {
  db: OfflineDB; order: KitchenOrder; products: LocalProduct[]; cart: SaleLine[];
  settings: Settings; save: (patch:Partial<Settings>)=>Promise<void>;
  change: (order:KitchenOrder)=>void; resume:(held:HeldCart)=>Promise<void>;
  hold:()=>Promise<void>; merge:(held:HeldCart)=>Promise<void>; close:()=>void;
};
function day(date:Date) {
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
export function Service({ db,order,products,cart,settings:s,save,change,resume,hold,merge,close }:Props) {
  const {locale}=useTranslation();
  const ar=locale==='ar';
  const tr=(fr:string,arabic:string)=>ar?arabic:fr;
  const tabs=ar?['القاعة','المطبخ','الحجوزات','النوادل','الوصفات','قائمة QR','التقارير']:
    ['Salle','Cuisine','Réservations','Serveurs','Recettes','Menu QR','Rapports'];
  const [tab,setTab]=useState(0);
  const [date,setDate]=useState(day(new Date()));
  const [dish,setDish]=useState('');
  const [now,setNow]=useState(Date.now());
  const [action,setAction]=useState('open');
  const scope=order.scope!;
  const prefix='ticket:'+scope+':';
  const held=useLiveQuery(()=>db.heldCarts.filter(c=>c.kitchen?.scope===scope).toArray(),[db,scope]);
  const tickets=useLiveQuery(async()=> (await db.meta.where('key').startsWith(prefix).toArray())
    .map(row=>JSON.parse(row.value) as Ticket).sort((a,b)=>a.time-b.time),[db,prefix]) ?? [];
  const sales=useLiveQuery(()=>db.sales.where('createdAtLocal').between(new Date(date+'T00:00').toISOString(),
    new Date(date+'T23:59:59.999').toISOString(),true,true).filter(x=>x.dining?.scope===scope).toArray(),[db,date,scope]) ?? [];
  const tables=Array.from({length:s.tables},(_,i)=>i+1);
  const name=(p:LocalProduct)=>ar&&p.nameAr||p.nameFr;
  const money=(v:number)=>formatCurrency(v,locale);
  const tableName=(n:number)=>tr('Table ','طاولة ')+n;
  const stages=ar?['جديد','قيد التحضير','جاهز','تم التقديم']:['À préparer','En cours','Prêt','Servi'];
  const summary=new Map<string,number>();
  for (const sale of sales) {
    const o=sale.dining!;
    for (const key of [services(ar)[o.service??0],tr('Serveur','النادل')+' · '+(o.waiter||'—'),o.table?tableName(o.table):'']) {
      if (key) summary.set(key,(summary.get(key)??0)+sale.totals.grandTotalCents);
    }
  }
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),15000);
    function key(e:KeyboardEvent){if(e.key==='Escape')close();}
    window.addEventListener('keydown',key);
    return ()=>{clearInterval(timer);window.removeEventListener('keydown',key);};
  },[close]);
  async function pick(n:number,other?:HeldCart) {
    if (action==='merge' && other) await merge(other);
    else if (other) await resume(other);
    else {
      const booking=s.bookings.find(b=>b.table===n && Math.abs(Date.parse(b.time)-now)<7200000);
      if(booking && !confirm(tr('Table réservée pour ','محجوزة باسم ')+booking.name+' · '+booking.time))return;
      if (action==='open' && cart.length && order.table && order.table!==n) {
        await hold();
        change({mode:order.mode, waiter:order.waiter, label:'',table:n,service:0});
      } else change({...order,table:n,service:0});
    }
    close();
  }
  const recipe=s.recipes[dish]??[];
  return <div className="fixed inset-0 z-50 bg-slate-950/50 p-1 sm:p-5">
    <section role="dialog" aria-modal="true" aria-label={tr('Service','الخدمة')} className={styles.room}>
      <header className="flex flex-wrap items-center gap-2 border-b p-3">
        {tabs.map((t,i)=><button key={t} aria-pressed={tab===i} onClick={()=>setTab(i)}>{t}{i===1&&tickets.length?' · '+tickets.length:''}</button>)}
        <button className="ms-auto" onClick={close}>{tr('Retour caisse','العودة')} ×</button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-4 md:p-6">
        {tab===0 && <>
          <div className="flex flex-wrap items-center gap-2">
            {services(ar).map((label,i)=><button key={i} aria-pressed={(order.service??0)===i}
              onClick={()=>change({...order,service:i,table:i?undefined:order.table})}>{label}</button>)}
            <select value={order.waiter??''} onChange={e=>change({...order,waiter:e.target.value})}>
              <option value="">{tr('Serveur','النادل')}</option>
              {Array.from(new Set([...s.waiters,...(order.waiter?[order.waiter]:[])])).map(w=><option key={w}>{w}</option>)}
            </select>
            <input maxLength={100} value={order.label} placeholder={order.service===2?tr('Client, téléphone, adresse','الزبون والهاتف والعنوان'):tr('Nom / note','الاسم أو ملاحظة')} onChange={e=>change({...order,label:e.target.value})}/>
          </div>
          <div className="my-5 flex flex-wrap items-center gap-3">
            <h2 className="me-auto">{describe(order,ar)}</h2>
            <button aria-pressed={action==='open'} onClick={()=>setAction('open')}>{tr('Ouvrir','فتح')}</button>
            <button disabled={!cart.length} aria-pressed={action==='move'} onClick={()=>setAction('move')}>{tr('Transférer','نقل')}</button>
            <button disabled={!cart.length} aria-pressed={action==='merge'} onClick={()=>setAction('merge')}>{tr('Fusionner','دمج')}</button>
          </div>
          <div className={styles.floor}>
            {tables.map(n=>{
              const other=held?.find(c=>c.kitchen?.table===n);
              const current=order.table===n;
              const booking=s.bookings.find(b=>b.table===n && Date.parse(b.time)>now-7200000 && day(new Date(b.time))===day(new Date(now)));
              const lines=current?cart:other?.lines;
              const state=current?'current':other?'busy':booking?'reserved':'free';
              return <button key={n} data-state={state} disabled={!held || (action==='move'&&!!other) || (action==='merge'&&!other)}
                onClick={()=>void pick(n,other)}>
                <b>{tableName(n)}</b>
                <span>{current?tr('En caisse','حالية'):other?tr('Occupée','مشغولة'):booking?tr('Réservée','محجوزة'):tr('Libre','متاحة')}</span>
                <small>{lines?.length?money(lines.reduce((v,l)=>v+l.lineTotalCents,0)):booking?.time.slice(11)}</small>
              </button>;
            })}
          </div>
          <div className="mt-4 flex items-center gap-2">{tr('Tables','الطاولات')}
            <button disabled={s.tables<=1 || order.table===s.tables || held?.some(c=>c.kitchen?.table===s.tables) || s.bookings.some(b=>b.table===s.tables)} onClick={()=>save({tables:s.tables-1})}>−</button>
            {s.tables}<button disabled={s.tables>=100} onClick={()=>save({tables:s.tables+1})}>+</button>
          </div>
        </>}
        {tab===1 && <div className="grid gap-4 md:grid-cols-3">
          {stages.slice(0,3).map((stage,i)=><div key={stage} className="rounded-xl bg-slate-100 p-3">
            <h2>{stage}</h2>
            {tickets.filter(t=>t.stage===i).map(t=><article key={t.id} className="my-3 rounded-lg border-t-4 border-teal-600 bg-white p-4">
              <b>{Math.max(0,Math.floor((now-t.time)/60000))} min</b>
              <p className="my-3 whitespace-pre-wrap break-words">{t.text}</p>
              <button aria-pressed="true" onClick={()=>db.transaction('rw',db.meta,async()=>{
                const key=prefix+t.id;
                const row=await db.meta.get(key);
                if(!row || row.value!==JSON.stringify(t))return;
                if(i===2)await db.meta.delete(key);
                else await db.meta.put({key,value:JSON.stringify({...t,stage:i+1})});
              })}>{stages[i+1]} →</button>
            </article>)}
          </div>)}
        </div>}
        {tab===2 && <>
          <form onSubmit={async e=>{
            e.preventDefault();
            const form=e.currentTarget;
            const f=new FormData(form);
            const booking={table:Number(f.get('table')),name:String(f.get('name')).trim(),time:String(f.get('time')),seats:Number(f.get('seats'))};
            if(!booking.name || Date.parse(booking.time)<Date.now())return alert(tr('Vérifiez le nom et la date','تحقق من الاسم والتاريخ'));
            if(s.bookings.some(b=>b.table===booking.table && Math.abs(Date.parse(b.time)-Date.parse(booking.time))<7200000))return alert(tr('Créneau déjà réservé','الموعد محجوز'));
            await save({bookings:[...s.bookings,booking].sort((a,b)=>a.time.localeCompare(b.time))});
            form.reset();
          }}>
            <select name="table">{tables.map(n=><option key={n} value={n}>{tableName(n)}</option>)}</select>
            <input name="name" required maxLength={70} placeholder={tr('Client','الزبون')}/>
            <input name="time" type="datetime-local" required/>
            <label>{tr('Couverts','عدد الأشخاص')} <input name="seats" required type="number" min="1" max="100" defaultValue="2"/></label>
            <button>{tr('Réserver · 2 h','حجز ساعتين')}</button>
          </form>
          {s.bookings.map((b,i)=><div className={styles.row} key={i}>
            <strong>{tableName(b.table)} · {b.name} × {b.seats}</strong>{b.time.replace('T',' ')}
            <button onClick={()=>save({bookings:s.bookings.filter(x=>x!==b)})}>{tr('Retirer','حذف')}</button>
          </div>)}
        </>}
        {tab===3 && <>
          <form onSubmit={async e=>{
            e.preventDefault();
            const form=e.currentTarget;
            const waiter=String(new FormData(form).get('waiter')).trim();
            if(waiter && !s.waiters.includes(waiter))await save({waiters:[...s.waiters,waiter]});
            form.reset();
          }}>
            <input required name="waiter" maxLength={40} placeholder={tr('Nom du serveur','اسم النادل')}/>
            <button>{tr('Ajouter','إضافة')}</button>
          </form>
          {s.waiters.map(w=><div className={styles.row} key={w}><b>{w}</b>
            <button onClick={()=>change({...order,waiter:w})} aria-pressed={order.waiter===w}>{tr('Affecter','تعيين')}</button>
            <button onClick={()=>save({waiters:s.waiters.filter(x=>x!==w)})}>{tr('Retirer','حذف')}</button>
          </div>)}
        </>}
        {tab===4 && <>
          <h2>{tr('Ingrédients par portion','مكونات الحصة')}</h2>
          <p className="mb-4">{tr('Le stock des ingrédients sera déduit à la place du plat. Utilisez les unités du catalogue.','تخصم المكونات بدلا من الطبق بوحدات المخزون.')}</p>
          <select value={dish} onChange={e=>setDish(e.target.value)}>
            <option value="">{tr('Choisir un plat','اختر طبقا')}</option>
            {products.map(p=><option value={p.id} key={p.id}>{name(p)} {s.recipes[p.id]?.length?'✓':''}</option>)}
          </select>
          {dish && <form key={dish} onSubmit={async e=>{
            e.preventDefault();
            const form=e.currentTarget;
            const f=new FormData(form);
            const productId=String(f.get('item'));
            const quantity=Number(f.get('qty'));
            await save({recipes:{...s.recipes,[dish]:[...recipe.filter(x=>x.productId!==productId),{productId,quantity}]}});
            form.reset();
          }}>
            <select required name="item"><option value="">{tr('Ingrédient','المكون')}</option>
              {products.filter(p=>p.id!==dish).map(p=><option key={p.id} value={p.id}>{name(p)} · {p.unit}</option>)}
            </select>
            <input required name="qty" type="number" min=".001" step=".001" placeholder={tr('Quantité','الكمية')}/>
            <button>{tr('Enregistrer','حفظ')}</button>
          </form>}
          {recipe.map(r=>{
            const p=products.find(x=>x.id===r.productId);
            return <div className={styles.row} key={r.productId}>{p?name(p):r.productId} · {r.quantity} {p?.unit}
              <button onClick={()=>save({recipes:{...s.recipes,[dish]:recipe.filter(x=>x!==r)}})}>{tr('Retirer','حذف')}</button>
            </div>;
          })}
        </>}
        {tab===5 && <MenuCode ar={ar} products={products} selected={s.menu} save={menu=>save({menu})}/>}
        {tab===6 && <>
          <input type="date" value={date} onChange={e=>{if(e.target.value)setDate(e.target.value);}}/>
          <h2 className="my-5">{sales.length} {tr('tickets sur ce poste','فواتير على هذا الجهاز')} · {money(sales.reduce((v,x)=>v+x.totals.grandTotalCents,0))}</h2>
          {Array.from(summary,([label,amount])=><div key={label} className={styles.row}>{label}<strong>{money(amount)}</strong></div>)}
        </>}
      </div>
    </section>
  </div>;
}
