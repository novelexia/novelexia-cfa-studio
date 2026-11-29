import {useEffect,useState} from 'react';
import {Download,RefreshCw} from 'lucide-react';
import {accountFetch,accountMessage} from '../lib/account-client';
import {CATALOG,type Scene} from '../lib/scene';
import {basisLabels,estimateProject,fcfa,priceLine,products,productRef,type Product,type QuoteLine,type Estimate} from '../lib/estimate';

type Catalog = {products:Product[];updated_at:string|null;messages:string[]};
type Props = {scene:Scene;connected:boolean;onSave:(settings:Estimate)=>void;onPdf:()=>void};

function NumberField({label,value,change,limit=10000000,step=1}:{label:string;value:number;change:(n:number)=>void;limit?:number;step?:number}){
  return <label className="field"><span>{label}</span><input key={value} type="number" min={0} max={limit} step={step}
    defaultValue={value} onBlur={e=>{const el=e.currentTarget,n=el.valueAsNumber;if(el.validity.valid&&Number.isFinite(n)){if(n!==value)change(n);}else el.value=String(value);}}/></label>;
}

export default function EstimatePanel({scene,connected,onSave,onPdf}:Props){
  const quote=estimateProject(scene),settings=quote.settings;
  const [catalog,setCatalog]=useState<Catalog>({products,updated_at:null,messages:[]}),[error,setError]=useState(''),[refreshing,setRefreshing]=useState(false);
  useEffect(()=>{if(!connected)return;const ac=new AbortController();accountFetch<Catalog>('/api/equipment/catalog',{signal:ac.signal}).then(setCatalog)
    .catch(e=>{if(!ac.signal.aborted)setError(accountMessage(e));});return()=>ac.abort();},[connected]);
  async function refresh(){setError('');setRefreshing(true);try{setCatalog(await accountFetch<Catalog>('/api/equipment/catalog/refresh',{method:'POST'}));}catch(e){setError(accountMessage(e));}finally{setRefreshing(false);}}
  function setLine(code:string,line:QuoteLine,changes:Partial<QuoteLine>){
    const {reference,source,unit_xof,minutes,basis,price_date}=line;
    onSave({...settings,items:{...settings.items,[code]:{reference,source,unit_xof,minutes,basis,price_date,...changes}}});
  }
  function selectProduct(code:string,line:QuoteLine,product:Product|undefined){
    setLine(code,line,product?{reference:productRef(product),source:product.url,unit_xof:product.unit_ht_xof??priceLine(code,{...settings,items:{}}).unit_xof,
      price_date:product.price_date??'',basis:product.unit_ht_xof==null?'allowance':'supplier'}:{reference:'',source:'',basis:'allowance',price_date:'',unit_xof:priceLine(code,{...settings,items:{}}).unit_xof});
  }
  return <div className="estimate-panel">
    <div className="estimate-heading"><p>Burkina Faso · FCFA (XOF) · {scene.levels.length} niveau(x)</p>
      <button className="button primary" onClick={onPdf}><Download size={16}/>Télécharger le devis PDF</button></div>
    <div className="estimate-totals"><div><small>Matériel et câbles HT</small><b>{fcfa(quote.supplies+quote.cable)}</b></div><div><small>Pose et plans HT</small><b>{fcfa(quote.labour+quote.design)}</b></div><div><small>Total TTC</small><b>{fcfa(quote.total)}</b></div></div>
    <p className="micro-note">Les prix « Budget indicatif » et les temps de pose sont des hypothèses modifiables. Renseignez les tarifs HT de votre fournisseur local pour établir le devis.</p>
    <details open className="quote-section"><summary>Pose, câblage et étude</summary><div className="quote-fields">
      {([['labour_xof_hour','Pose (FCFA/h)',10000000,1],['design_hours','Préparation des plans (h)',10000,.25],['design_xof_hour','Étude (FCFA/h)',10000000,1],['cable_xof_m','Câble CFA (FCFA/m)',10000000,1],['lighting_cable_m','Câble d’éclairage à poser (m)',1000000,.01],['lighting_cable_xof_m','Câble d’éclairage (FCFA/m)',10000000,1],['tax_percent','TVA (%)',100,.01]] as const).map(([key,label,limit,step])=><NumberField key={key} label={label} value={settings[key]} limit={limit} step={step} change={n=>onSave({...settings,[key]:n})}/>)}
      </div><p className="micro-note">{quote.cableMetres.toFixed(1)} m de câbles CFA calculés · {quote.unrouted} liaison(s) à métrer. Saisissez le métré d’alimentation des luminaires d’après le plan électrique. Montant de TVA estimé {fcfa(quote.tax)}.</p></details>
    <section><h3>Matériel du projet</h3>{!quote.rows.length&&<p>Placez un équipement sur le plan pour ajouter un poste au devis.</p>}
      {quote.rows.map(row=>{const choices=catalog.products.filter(p=>p.symbol===row.code),selected=choices.find(p=>productRef(p)===row.reference);return <details className="quote-section" key={row.code}>
        <summary>{row.qty} × {row.label} <strong>{fcfa(row.material+row.labour)}</strong></summary>
        <div className="field"><label>Modèle du catalogue<select value={selected?productRef(selected):''} onChange={e=>selectProduct(row.code,row,choices.find(p=>productRef(p)===e.target.value))}>
          <option value="">Référence libre</option>{choices.map(p=><option key={productRef(p)} value={productRef(p)}>{productRef(p)} · {p.label}</option>)}</select></label></div>
        <label className="field"><span>Référence retenue</span><input key={row.reference} defaultValue={row.reference} maxLength={200} placeholder="Fabricant et référence" onBlur={e=>{if(e.target.value!==row.reference)setLine(row.code,row,{reference:e.target.value.trim(),basis:row.basis==='manual'?'manual':'allowance',unit_xof:row.basis==='supplier'?priceLine(row.code,{...settings,items:{}}).unit_xof:row.unit_xof,source:'',price_date:''});}}/></label>
        <div className="quote-fields"><NumberField label="Prix unitaire HT (FCFA)" value={row.unit_xof} limit={1000000000} change={n=>setLine(row.code,row,{unit_xof:n,basis:'manual',price_date:'',source:''})}/>
          <NumberField label="Pose par unité (min)" value={row.minutes} limit={10000} step={.25} change={n=>setLine(row.code,row,{minutes:n})}/></div>
        <p>{basisLabels[row.basis]} {row.price_date} · Matériel {fcfa(row.material)} · Pose {fcfa(row.labour)}</p>
        {selected?.unit_ht_xof!=null&&<button className="button subtle" onClick={()=>selectProduct(row.code,row,selected)}>Reprendre le prix fournisseur · {fcfa(selected.unit_ht_xof)}</button>}
      </details>;})}
    </section>
    <details className="quote-section"><summary>Catalogue de matériel réel ({catalog.products.length})</summary>
      {connected&&<button className="button subtle" disabled={refreshing} onClick={refresh}><RefreshCw size={15}/>{refreshing?'Actualisation…':'Actualiser depuis Internet'}</button>}
      {catalog.updated_at&&<p className="micro-note">Catalogue actualisé le {new Date(catalog.updated_at).toLocaleDateString('fr-FR')}.</p>}
      <div role="status">{catalog.messages.map(m=><p className="micro-note" key={m}>{m}</p>)}</div>
      {error&&<p role="alert">{error}</p>}
      {catalog.products.map(p=><article className="product-reference" key={p.symbol+productRef(p)}><b>{p.label}</b><span>{CATALOG[p.symbol]?.label} · {productRef(p)}</span>
        {p.technical_description&&<small>{p.technical_description}</small>}
        <small>{p.unit_ht_xof!=null?fcfa(p.unit_ht_xof)+' HT · '+p.price_date:'Tarif local à confirmer'} · <a href={p.url} target="_blank" rel="noreferrer">Source</a></small></article>)}
    </details>
  </div>;
}
