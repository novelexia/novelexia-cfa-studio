import {useEffect,useRef,useState} from 'react';
import {Download,Trash2} from 'lucide-react';
import {accountFetch,accountMessage,jsonBody} from '../lib/account-client';
import {uid,type Scene} from '../lib/scene';
import {basisLabels,catalogPrice,estimateProject,fcfa,offerKey,priceLine,products,productRef,type EquipmentCatalog,type Product,type QuoteLine,type Estimate} from '../lib/estimate';
import {CatalogBrowser,TrustedSources,type CatalogAction} from './EquipmentCatalog';
import {useAccount} from './AccountGate';

type Props={scene:Scene;onSave:(settings:Estimate)=>void;onPdf:()=>void};
function NumberField({label,value,change,limit=10000000,min=0,step=1}:{label:string;value:number;change:(n:number)=>void;limit?:number;min?:number;step?:number}){
  return <label className="field"><span>{label}</span><input key={value} type="number" min={min} max={limit} step={step}
    defaultValue={value} onBlur={e=>{const el=e.currentTarget,n=el.valueAsNumber;if(el.validity.valid&&Number.isFinite(n)){if(n!==value)change(n);}else el.value=String(value);}}/></label>;
}

export default function EstimatePanel({scene,onSave,onPdf}:Props){
  const {user,preview}=useAccount(),quote=estimateProject(scene),settings=quote.settings;
  const [tab,setTab]=useState<'quote'|'catalog'|'sources'>('quote');
  const [catalog,setCatalog]=useState<EquipmentCatalog>({products,sources:[],updated_at:null,messages:[]});
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
  const requestNumber=useRef(0);
  useEffect(()=>{const controller=new AbortController(),id=++requestNumber.current;
    accountFetch<EquipmentCatalog>('/api/equipment/catalog',{signal:controller.signal}).then(value=>{if(id===requestNumber.current)setCatalog(value);})
      .catch(e=>{if(!controller.signal.aborted&&id===requestNumber.current)setError(accountMessage(e));});return()=>controller.abort();},[]);
  const action:CatalogAction=async(path,method,data)=>{
    const id=++requestNumber.current;setBusy(true);setError('');setStatus('');
    try{const updated=await accountFetch<EquipmentCatalog>('/api/equipment'+path,{method,...(data?jsonBody(data):{})});if(id!==requestNumber.current)return false;
      setCatalog(updated);
      setStatus(path.endsWith('/refresh')?'Actualisation terminée.':'Catalogue enregistré.');return true;
    }catch(e){if(id===requestNumber.current)setError(accountMessage(e));return false;}finally{if(id===requestNumber.current)setBusy(false);}
  };
  function setLine(code:string,changes:Partial<QuoteLine>){
    onSave({...settings,items:{...settings.items,[code]:{...priceLine(code,settings),...changes}}});
  }
  function apply(p:Product){
    const line=catalogPrice(p);setLine(p.symbol,{...line,minutes:priceLine(p.symbol,settings).minutes});
    setStatus(productRef(p)+' retenu pour les équipements du plan.');
  }
  function add(p:Product){
    if((settings.extras?.length??0)>=500){setError('Le devis contient déjà 500 postes supplémentaires.');return;}
    const line={...catalogPrice(p),id:uid('poste'),qty:1,label:p.label};
    onSave({...settings,extras:[...settings.extras??[],line]});setStatus(p.label+' ajouté au devis.');
  }
  const counts=Object.fromEntries(quote.rows.map(r=>[r.code,r.qty]));
  return <div className="estimate-panel">
    <div className="estimate-heading"><p>Burkina Faso · FCFA (XOF) · {scene.levels.length} niveau(x)</p>
      <button className="button primary" onClick={onPdf}><Download size={16}/>Télécharger le devis PDF</button></div>
    <nav className="quote-nav" aria-label="Devis et catalogue">{([['quote','Devis'],['catalog','Catalogue'],['sources','Sources de confiance']] as const).map(([key,label])=>
      <button key={key} aria-pressed={tab===key} onClick={()=>{setTab(key);setStatus('');}}>{label}</button>)}</nav>
    {error&&<p className="notice" role="alert">{error}</p>}
    <div className="catalog-feedback" role="status">{status}</div>
    {tab==='catalog'&&<CatalogBrowser catalog={catalog} action={action} busy={busy} preview={preview} counts={counts} onAdd={add} onApply={apply}/>}
    {tab==='sources'&&<TrustedSources sources={catalog.sources} admin={user.role==='admin'} preview={preview} action={action} busy={busy}/>}
    {tab==='quote'&&<>
      <div className="estimate-totals"><div><small>Matériel et câbles HT</small><b>{fcfa(quote.supplies+quote.cable)}</b></div>
        <div><small>Pose et plans HT</small><b>{fcfa(quote.labour+quote.design)}</b></div><div><small>Total TTC</small><b>{fcfa(quote.total)}</b></div></div>
      <section><h3>Matériel du projet</h3><p className="micro-note">Les quantités proviennent des plans. Ouvrez une ligne pour changer de modèle ou de prix.</p>
      {quote.rows.map(row=>{const choices=catalog.products.filter(p=>p.symbol===row.code);
        const selected=choices.find(p=>productRef(p)===row.reference && (row.source_id?(p.source_id??'manufacturer')===row.source_id:catalogPrice(p).basis===row.basis&&p.url===row.source));
        return <details className="quote-section" key={row.code}><summary>
          <b>{row.qty} × {row.label}</b><strong>{fcfa(row.material)} HT</strong>
          <small>{row.reference||'Référence à choisir'} · {fcfa(row.unit_xof)} / unité · {basisLabels[row.basis]} {row.price_date} {row.source_name}</small></summary>
          <label className="field"><span>Modèle du catalogue</span><select value={selected?offerKey(selected):''} onChange={e=>{
            const p=choices.find(item=>offerKey(item)===e.target.value);
            if(p)apply(p);else setLine(row.code,{...priceLine(row.code,{...settings,items:{}}),reference:'',source:'',source_id:'',source_name:'',minutes:row.minutes});
          }}><option value="">Référence libre</option>{choices.map(p=><option key={offerKey(p)} value={offerKey(p)}>{productRef(p)} · {fcfa(catalogPrice(p).unit_xof)} · {p.source_name??'Fabricant'}</option>)}</select></label>
          <label className="field"><span>Référence retenue</span><input key={row.reference} defaultValue={row.reference} maxLength={200} onBlur={e=>{
            if(e.target.value.trim()!==row.reference)setLine(row.code,{reference:e.target.value.trim(),basis:'manual',source:'',source_id:'',source_name:'',price_date:''});
          }}/></label>
          <div className="quote-fields"><NumberField label="Prix unitaire HT (FCFA)" value={row.unit_xof} limit={1000000000}
            change={n=>setLine(row.code,{unit_xof:n,basis:'manual',source:'',source_id:'',source_name:'',price_date:new Date().toISOString().slice(0,10)})}/>
            <NumberField label="Pose par unité (min)" value={row.minutes} limit={10000} step={.25} change={n=>setLine(row.code,{minutes:n})}/></div>
          <p>Pose {row.qty} × {row.minutes} min · {fcfa(row.labour)} HT</p>
          {row.source&&/^https:\/\//i.test(row.source)&&<a href={row.source} target="_blank" rel="noreferrer">Fiche du prix retenu</a>}
          {selected?.unit_ht_xof!=null&&<button className="button subtle" onClick={()=>apply(selected)}>Reprendre le tarif catalogue · {fcfa(selected.unit_ht_xof)}</button>}
        </details>;})}
      {!quote.rows.length&&<p>Aucun équipement placé sur le plan.</p>}</section>
      <section><div className="estimate-heading"><h3>Postes supplémentaires</h3><button className="button subtle" onClick={()=>setTab('catalog')}>Choisir au catalogue</button></div>
      {quote.extras.map(row=>{
        const current=catalog.products.find(p=>productRef(p)===row.reference && (p.source_id??'manufacturer')===row.source_id);
        const change=(patch:Partial<QuoteLine>&{qty?:number})=>onSave({...settings,extras:settings.extras!.map(r=>r.id===row.id?{...r,...patch}:r)});
        return <div className="quote-section" key={row.id}><b>{row.label}</b><strong> · {fcfa(row.material)} HT</strong>
        <p>{row.reference} · {fcfa(row.unit_xof)} / unité · {basisLabels[row.basis]} {row.source_name} {row.price_date}</p>
        <div className="quote-fields"><NumberField label={'Quantité · '+row.label} value={row.qty} min={1} limit={100000}
          change={qty=>change({qty})}/>
          <NumberField label="Prix unitaire HT (FCFA)" value={row.unit_xof} limit={1000000000}
            change={unit_xof=>change({unit_xof,basis:'manual',source:'',source_name:'Prix du projet',price_date:new Date().toISOString().slice(0,10)})}/>
          <NumberField label="Pose par unité (min)" value={row.minutes} limit={10000} step={.25}
            change={minutes=>change({minutes})}/></div>
        {current?.unit_ht_xof!=null&&(current.unit_ht_xof!==row.unit_xof||current.price_date!==row.price_date)&&<button className="button subtle" onClick={()=>change({...catalogPrice(current),minutes:row.minutes})}>Reprendre le tarif catalogue · {fcfa(current.unit_ht_xof)}</button>}
        <button className="text-button" onClick={()=>onSave({...settings,extras:settings.extras!.filter(r=>r.id!==row.id)})}><Trash2 size={14}/>Retirer ce poste</button></div>;})}</section>
      <details className="quote-section"><summary>Pose, câblage et étude</summary><div className="quote-fields">
        {([['labour_xof_hour','Pose (FCFA/h)',10000000,1],['design_hours','Préparation des plans (h)',10000,.25],['design_xof_hour','Étude (FCFA/h)',10000000,1],['cable_xof_m','Câble CFA (FCFA/m)',10000000,1],['lighting_cable_m','Câble d’éclairage complémentaire (m)',1000000,.01],['lighting_cable_xof_m','Câble d’éclairage (FCFA/m)',10000000,1],['tax_percent','TVA (%)',100,.01]] as const).map(([key,label,limit,step])=>
          <NumberField key={key} label={label} value={settings[key]} limit={limit} step={step} change={n=>onSave({...settings,[key]:n})}/>)}</div></details>
      <dl className="quote-breakdown">{[
        ['Équipements HT',fcfa(quote.supplies)],[`Câbles CFA · ${quote.cableMetres.toLocaleString('fr-FR',{maximumFractionDigits:2})} m × ${fcfa(settings.cable_xof_m)}/m`,fcfa(quote.routedCable)],
        [`Éclairage · ${quote.calculatedLightingMetres.toLocaleString('fr-FR',{maximumFractionDigits:2})} m calculés + ${settings.lighting_cable_m} m saisis × ${fcfa(settings.lighting_cable_xof_m)}/m`,fcfa(quote.lightingCable)],
        ['Pose des équipements',fcfa(quote.labour)],[`Étude · ${settings.design_hours} h × ${fcfa(settings.design_xof_hour)}/h`,fcfa(quote.design)],
        ['Total HT',fcfa(quote.subtotal)],[`TVA · ${settings.tax_percent} %`,fcfa(quote.tax)],['Total TTC',fcfa(quote.total)]
      ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {quote.unrouted>0&&<p className="micro-note">{quote.unrouted} liaison(s) restent à métrer.</p>}
    </>}
  </div>;
}
