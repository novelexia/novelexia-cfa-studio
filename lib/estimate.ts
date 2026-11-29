import book from '../backend/equipment/catalog.json';
import {CATALOG, type Scene} from './scene';

export type QuoteLine = {source_id?:string;source_name?:string;reference:string;unit_xof:number;minutes:number;basis:'allowance'|'manual'|'supplier';source:string;price_date:string};
export type ExtraLine = QuoteLine & {id:string;label:string;qty:number};
export type Estimate = typeof book.defaults & {items:Record<string,QuoteLine>;extras?:ExtraLine[]};
export type Product = {symbol:string;manufacturer:string;reference:string;label:string;url:string|null;basis?:QuoteLine['basis'];source_name?:string;source_id?:string;unit_ht_xof?:number;price_date?:string;technical_description?:string;verified_at?:string};
export type SupplierSource={id:string;name:string;url:string;enabled:boolean;managed?:boolean;updated_at?:string|null;last_error?:string|null};
export type EquipmentCatalog={products:Product[];sources:SupplierSource[];updated_at:string|null;messages:string[]};
export const products: Product[]=book.products;
export const defaults:Estimate={...book.defaults,items:{}};
export const allowances:Record<string,{unit_xof:number;minutes:number}>=book.allowances;
export const fcfa=(amount:number)=>Math.round(amount).toLocaleString('fr-FR')+' FCFA';
export const basisLabels={allowance:'Budget indicatif',manual:'Prix saisi',supplier:'Offre fournisseur'};
export const productRef=(p:Product)=>p.manufacturer+' · '+p.reference;

export const offerKey=(p:Product)=>JSON.stringify([p.symbol,p.manufacturer,p.reference,p.source_id??'manufacturer']);
export function catalogPrice(p:Product):QuoteLine {
  return {reference:productRef(p),source:p.url??'',source_id:p.source_id??'manufacturer',source_name:p.source_name??'Fiche fabricant',
    unit_xof:p.unit_ht_xof??allowances[p.symbol]?.unit_xof??0,minutes:allowances[p.symbol]?.minutes??0,
    basis:p.unit_ht_xof==null?'allowance':p.basis??'supplier',price_date:p.price_date??''};
}

export function priceLine(code:string,settings:Estimate):QuoteLine {
  if(settings.items[code]) return settings.items[code];
  const product=products.find(p=>p.symbol===code);
  return {...allowances[code],reference:product?productRef(product):'',basis:'allowance',source:product?.url??'',price_date:''};
}

export function estimateProject(scene:Scene) {
  const settings={...defaults,...scene.estimate};
  const counts=new Map<string,number>();
  let cableMetres=0,calculatedLightingMetres=0,unrouted=0;
  for(const level of scene.levels)for(const d of level.devices){
    counts.set(d.symbol_code,(counts.get(d.symbol_code)??0)+1);
    if(level.calibrated){
      if(level.wired_lighting&&d.symbol_code==='LIGHT')calculatedLightingMetres+=d.cable.calc_length_m??0;
      else cableMetres+=d.cable.calc_length_m??0;
    }
    if(d.cable.type && (!level.calibrated||d.cable.calc_length_m===null))unrouted++;
  }
  const rows=Array.from(counts).sort(([a],[b])=>a.localeCompare(b)).map(([code,qty])=>{
    const line=priceLine(code,settings);
    return {...line,code,qty,label:CATALOG[code].label,material:qty*line.unit_xof,
      labour:Math.round(qty*line.minutes*settings.labour_xof_hour/60)};
  });
  const extras=(settings.extras??[]).map(r=>({...r,material:r.qty*r.unit_xof,labour:Math.round(r.qty*r.minutes*settings.labour_xof_hour/60)}));
  const all=[...rows,...extras];
  const supplies=all.reduce((a,r)=>a+r.material,0),labour=all.reduce((a,r)=>a+r.labour,0);
  const lightingMetres=calculatedLightingMetres+settings.lighting_cable_m;
  const routedCable=Math.round(cableMetres*settings.cable_xof_m),lightingCable=Math.round(lightingMetres*settings.lighting_cable_xof_m);
  const cable=routedCable+lightingCable,design=Math.round(settings.design_hours*settings.design_xof_hour);
  const subtotal=supplies+labour+cable+design,tax=Math.round(subtotal*settings.tax_percent/100);
  return {rows,extras,supplies,labour,design,cable,routedCable,lightingCable,cableMetres,calculatedLightingMetres,lightingMetres,unrouted,subtotal,tax,total:subtotal+tax,settings};
}
