import { useState } from 'react';
import type { LocalProduct } from '../../lib/db/offline-db';
import { effectivePriceCents } from '../../lib/pricing';

const { QR } = require('qr-image/lib/qr-base') as { QR: (text: string, level: string) => number[][] };

export function MenuCode({ products, selected, save, ar }: {
  products: LocalProduct[]; selected: string[]; save: (ids:string[])=>void; ar:boolean;
}) {
  const [url,setUrl] = useState('');
  const [page,setPage] = useState(0);
  const pages:string[] = [];
  const bytes = (s:string) => new TextEncoder().encode(s).length;
  for (const p of products.filter(p=>selected.includes(p.id))) {
    const row = (ar && p.nameAr || p.nameFr).slice(0,100) + ' · ' + effectivePriceCents(p)/100 + ' DA\n';
    if (!pages.length || bytes(pages[pages.length-1]+row)>600) pages.push('');
    pages[pages.length-1]+=row;
  }
  const index = Math.min(page,pages.length-1);
  const text = url ? (/^https?:\/\/\S+$/i.test(url) ? url : '') : pages[index];
  const matrix = text ? QR(text,'M') : [];
  return <div className="grid gap-6 md:grid-cols-2">
    <div>
      <label>{ar?'رابط القائمة أو اختر المنتجات':'Lien du menu ou sélection de produits'}
        <input type="url" maxLength={450} placeholder="https://" value={url} onChange={e=>setUrl(e.target.value.trim())}/>
      </label>
      {!url && products.map(p=><label className="flex items-center gap-2 border-b py-2" key={p.id}>
        <input type="checkbox" checked={selected.includes(p.id)} onChange={e=>save(e.target.checked ? [...selected,p.id] : selected.filter(id=>id!==p.id))}/>
        {ar && p.nameAr || p.nameFr} · {effectivePriceCents(p)/100} DA
      </label>)}
    </div>
    {text && <div className="self-start text-center md:sticky md:top-0">
      <svg className="mx-auto w-full max-w-sm" shapeRendering="crispEdges" viewBox={`-4 -4 ${matrix.length+8} ${matrix.length+8}`}>
        <rect x="-4" y="-4" width={matrix.length+8} height={matrix.length+8} fill="white"/>
        <path d={matrix.map((row,y)=>row.map((v,x)=>v?`M${x} ${y}h1v1h-1Z`:'').join('')).join('')}/>
      </svg>
      {!url && pages.map((_,i)=><button key={i} aria-pressed={index===i} onClick={()=>setPage(i)}>{i+1}</button>)}
      <p className="whitespace-pre-line break-words">{text}</p>
    </div>}
  </div>;
}
