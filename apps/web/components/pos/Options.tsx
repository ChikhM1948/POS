import type { SaleLine } from '@pos-dz/shared';
import { v4 as uuid } from 'uuid';
import { lineTotalCents } from '../../lib/pricing';

export function Options({line,ar,apply,close}:{line:SaleLine;ar:boolean;apply:(l:SaleLine)=>void;close:()=>void}) {
  const tr=(fr:string,arabic:string)=>ar?arabic:fr;
  return <div className="fixed inset-0 z-50 grid place-items-center scrim p-4">
    <form className="grid max-h-[90vh] w-full max-w-md gap-4 overflow-auto rounded-xl bg-white p-6 text-neutral-900 [&_input]:rounded-lg [&_input]:border [&_input]:p-3 [&_select]:rounded-lg [&_select]:border [&_select]:p-3"
      onSubmit={e=>{
        e.preventDefault();
        const f=new FormData(e.currentTarget);
        const note=['size','sugar','extras'].map(k=>String(f.get(k)).trim()).filter(Boolean).join(', ');
        const extra=Math.round(Number(f.get('price'))*100);
        if (!note) return;
        const unitPriceCents=line.unitPriceCents+extra;
        apply({...line,optionId:uuid(),name:{fr:line.name.fr+' · '+note,ar:(line.name.ar||line.name.fr)+' · '+note},
          unitPriceCents,lineTotalCents:lineTotalCents(unitPriceCents,line.quantity,line.discountCents)});
      }}>
      <h2 className="text-lg font-bold">{line.quantity} × {ar && line.name.ar || line.name.fr}</h2>
      <select name="size"><option value="">{tr('Taille','الحجم')}</option>
        {(ar?['صغير','متوسط','كبير']:['Petit','Moyen','Grand']).map(v=><option key={v}>{v}</option>)}
      </select>
      <select name="sugar"><option value="">{tr('Sucre','السكر')}</option>
        {(ar?['بدون سكر','عادي','سكر إضافي']:['Sans sucre','Sucre normal','Sucre en plus']).map(v=><option key={v}>{v}</option>)}
      </select>
      <input name="extras" maxLength={70} placeholder={tr('Suppléments / instructions','إضافات أو تعليمات')}/>
      <label>{tr('Supplément par article (DA)','إضافة لكل وحدة (دج)')} <input name="price" type="number" min="0" max="100000" step=".01" defaultValue="0"/></label>
      <div className="flex justify-between"><button type="button" onClick={close}>{tr('Annuler','إلغاء')}</button>
        <button className="rounded-lg bg-brand-700 px-4 py-3 text-white">{tr('Appliquer','تطبيق')}</button>
      </div>
    </form>
  </div>;
}
