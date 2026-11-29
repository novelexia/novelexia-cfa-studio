import book from '../backend/equipment/catalog.json';
import {CATALOG, type Scene} from './scene';

export type QuoteLine = {reference:string;unit_xof:number;minutes:number;basis:'allowance'|'manual'|'supplier';source:string;price_date:string};
export type Estimate = typeof book.defaults & {items:Record<string,QuoteLine>};
export type Product = {symbol:string;manufacturer:string;reference:string;label:string;url:string;unit_ht_xof?:number;price_date?:string;technical_description?:string;verified_at?:string};
export const products: Product[]=book.products;
export const defaults:Estimate={...book.defaults,items:{}};
const allowances:Record<string,{unit_xof:number;minutes:number}>=book.allowances;
export const fcfa=(amount:number)=>Math.round(amount).toLocaleString('fr-FR')+' FCFA';
export const basisLabels={allowance:'Budget indicatif',manual:'Prix saisi',supplier:'Offre fournisseur'};
export const productRef=(p:Product)=>p.manufacturer+' · '+p.reference;

export function priceLine(code:string,settings:Estimate):QuoteLine {
  if(settings.items[code]) return settings.items[code];
  const product=products.find(p=>p.symbol===code);
  return {...allowances[code],reference:product?productRef(product):'',basis:'allowance',source:product?.url??'',price_date:''};
}

export function estimateProject(scene:Scene) {
  const settings={...defaults,...scene.estimate};
  const counts=new Map<string,number>();
  let cableMetres=0,unrouted=0;
  for(const level of scene.levels)for(const d of level.devices){
    counts.set(d.symbol_code,(counts.get(d.symbol_code)??0)+1);
    cableMetres+=d.cable.calc_length_m??0;
    if(d.cable.type && d.cable.calc_length_m===null)unrouted++;
  }
  const rows=Array.from(counts).sort(([a],[b])=>a.localeCompare(b)).map(([code,qty])=>{
    const line=priceLine(code,settings);
    return {...line,code,qty,label:CATALOG[code].label,material:qty*line.unit_xof,
      labour:Math.round(qty*line.minutes*settings.labour_xof_hour/60)};
  });
  const supplies=rows.reduce((a,r)=>a+r.material,0),labour=rows.reduce((a,r)=>a+r.labour,0);
  const routedCable=Math.round(cableMetres*settings.cable_xof_m),lightingCable=Math.round(settings.lighting_cable_m*settings.lighting_cable_xof_m);
  const cable=routedCable+lightingCable,design=Math.round(settings.design_hours*settings.design_xof_hour);
  const subtotal=supplies+labour+cable+design,tax=Math.round(subtotal*settings.tax_percent/100);
  return {rows,supplies,labour,design,cable,routedCable,lightingCable,cableMetres,unrouted,subtotal,tax,total:subtotal+tax,settings};
}
