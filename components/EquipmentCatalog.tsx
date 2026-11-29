import {useState, type FormEvent} from 'react';
import {ExternalLink, Plus, RefreshCw} from 'lucide-react';
import {CATALOG} from '../lib/scene';
import {basisLabels, catalogPrice, fcfa, offerKey, productRef, type EquipmentCatalog, type Product, type SupplierSource} from '../lib/estimate';

export type CatalogAction = (path:string, method:string, data?:unknown)=>Promise<boolean>;
const today=()=>new Date().toISOString().slice(0,10);
const familyName=(code:string)=>CATALOG[code]?.label??'Accessoire / fourniture';
const emptyProduct=()=>({symbol:'ACCESSORY',manufacturer:'',reference:'',label:'',url:'',unit_ht_xof:'',price_date:today()});

function ProductForm({product,onDone,action,busy}:{product:Product|null;onDone:()=>void;action:CatalogAction;busy:boolean}){
  const [form,setForm]=useState(()=>product?{...emptyProduct(),...product,url:product.url??'',unit_ht_xof:String(product.unit_ht_xof??''),price_date:product.price_date??today()}:emptyProduct());
  function field(key:keyof ReturnType<typeof emptyProduct>,value:string){setForm(f=>({...f,[key]:value}));}
  async function submit(e:FormEvent){e.preventDefault();
    if(await action('/catalog/products',product?'PUT':'POST',{symbol:form.symbol,manufacturer:form.manufacturer.trim(),reference:form.reference.trim(),label:form.label.trim(),
      url:form.url.trim()||null,unit_ht_xof:Number(form.unit_ht_xof),price_date:form.price_date}))onDone();
  }
  return <form className="catalog-form" onSubmit={submit}><h3>{product?'Mettre à jour le prix atelier':'Nouvel équipement'}</h3>
    <div className="quote-fields"><label className="field"><span>Famille d’équipement</span><select disabled={!!product} value={form.symbol} onChange={e=>field('symbol',e.target.value)}>
      <option value="ACCESSORY">Accessoire / fourniture</option>{Object.entries(CATALOG).map(([code,c])=><option key={code} value={code}>{c.label}</option>)}</select></label>
    {([['label','Désignation',160],['manufacturer','Fabricant',95],['reference','Référence fabricant',95]] as const).map(([key,label,max])=><label key={key} className="field"><span>{label}</span>
      <input autoFocus={!product&&key==='label'} required maxLength={max} disabled={!!product&&key!=='label'} value={form[key]} onChange={e=>field(key,e.target.value)}/></label>)}
    <label className="field"><span>Prix catalogue HT (FCFA)</span><input autoFocus={!!product} required type="number" min="0" max="1000000000" step="1" value={form.unit_ht_xof} onChange={e=>field('unit_ht_xof',e.target.value)}/></label>
    <label className="field"><span>Date du tarif</span><input required type="date" max={today()} value={form.price_date} onChange={e=>field('price_date',e.target.value)}/></label>
    <label className="field"><span>Fiche produit (HTTPS, facultatif)</span><input type="url" pattern="https://.+" maxLength={500} value={form.url} onChange={e=>field('url',e.target.value)}/></label></div>
    <div className="catalog-controls"><button type="submit" disabled={busy} className="button primary">Enregistrer au catalogue</button><button type="button" className="button subtle" onClick={onDone}>Annuler</button></div>
  </form>;
}

export function CatalogBrowser({catalog,action,busy,preview,onAdd,onApply,counts}:{catalog:EquipmentCatalog;action:CatalogAction;busy:boolean;preview:boolean;
  onAdd:(p:Product)=>void;onApply:(p:Product)=>void;counts:Record<string,number>}){
  const [search,setSearch]=useState(''),[editor,setEditor]=useState<Product|null|undefined>(undefined);
  const query=search.trim().toLocaleLowerCase('fr');
  const matches=catalog.products.filter(p=>(p.label+' '+productRef(p)+' '+familyName(p.symbol)).toLocaleLowerCase('fr').includes(query));
  return <section className="catalog-browser">
    <div className="catalog-controls"><button className="button primary" onClick={()=>setEditor(null)}><Plus size={15}/>Ajouter un équipement</button>
      {!preview&&<button className="button subtle" disabled={busy} onClick={()=>action('/catalog/refresh','POST')}><RefreshCw size={15}/>{busy?'Actualisation…':'Actualiser depuis Internet'}</button>}</div>
    {editor!==undefined&&<ProductForm key={editor?offerKey(editor):'new'} product={editor} busy={busy} action={action} onDone={()=>setEditor(undefined)}/>}
    <label className="field"><span>Rechercher dans le catalogue</span><input type="search" placeholder="Désignation, famille, fabricant ou référence" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    {catalog.updated_at&&<small>Dernière actualisation des sources le {new Date(catalog.updated_at).toLocaleString('fr-FR')}.</small>}
    {catalog.messages.map((m,i)=><p className="micro-note" key={i}>{m}</p>)}
    {!matches.length&&<p>Aucune référence pour cette recherche.</p>}
    {matches.map(p=>{const price=catalogPrice(p);return <article className="catalog-item" key={offerKey(p)}>
      <div><b>{p.label}</b><small>{productRef(p)} · {familyName(p.symbol)}</small></div>
      <div className="catalog-price"><b>{fcfa(price.unit_xof)} HT</b><small>{basisLabels[price.basis]}{price.price_date&&' · '+price.price_date}</small></div>
      {p.technical_description&&<small>{p.technical_description}{p.verified_at&&' · Fiche vérifiée le '+p.verified_at}</small>}
      <small>{price.source_name}{p.url&&<> · <a href={p.url} target="_blank" rel="noreferrer">Fiche produit <ExternalLink size={11}/></a></>}</small>
      <div className="catalog-controls">{counts[p.symbol]>0&&<button className="button subtle" onClick={()=>onApply(p)}>Appliquer aux {counts[p.symbol]} du plan</button>}
        <button className="button subtle" onClick={()=>onAdd(p)}>Ajouter au devis</button>
        <button className="text-button" onClick={()=>setEditor(p)}>Saisir un prix atelier</button></div>
    </article>;})}
  </section>;
}

export function TrustedSources({sources,admin,preview,action,busy}:{sources:SupplierSource[];admin:boolean;preview:boolean;action:CatalogAction;busy:boolean}){
  const [form,setForm]=useState<{id?:string;name:string;url:string;enabled:boolean}|null>(null);
  async function submit(e:FormEvent){e.preventDefault();if(!form)return;
    if(await action(form.id?'/sources/'+form.id:'/sources',form.id?'PUT':'POST',{name:form.name.trim(),url:form.url.trim(),enabled:form.enabled}))setForm(null);
  }
  return <section className="catalog-browser">
    <p>Les sources actives fournissent des prix unitaires HT en FCFA pour le Burkina Faso. Chaque actualisation lit leur flux JSON et conserve le dernier tarif disponible si une source échoue.</p>
    {preview&&<p className="micro-note">Les sources de démonstration sont enregistrées dans ce navigateur. Les tarifs en ligne sont actualisés sur le serveur du studio.</p>}
    {admin?<button className="button subtle" onClick={()=>setForm({name:'',url:'',enabled:true})}><Plus size={15}/>Ajouter une source</button>:<p className="micro-note">L’administration gère la liste des sources partagées.</p>}
    {form&&<form className="catalog-form" onSubmit={submit}><div className="quote-fields">
      <label className="field"><span>Nom du fournisseur</span><input autoFocus required maxLength={100} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
      <label className="field"><span>URL du flux JSON (HTTPS)</span><input type="url" required pattern="https://.+" maxLength={500} value={form.url} onChange={e=>setForm({...form,url:e.target.value})}/></label></div>
      <label className="check-row"><input type="checkbox" checked={form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>Utiliser cette source pour les prix</label>
      <div className="catalog-controls"><button className="button primary" type="submit" disabled={busy}>Enregistrer la source</button><button className="button subtle" type="button" onClick={()=>setForm(null)}>Annuler</button></div></form>}
    {!sources.length&&<p>Aucun flux fournisseur configuré.</p>}
    {sources.map(source=><article className="catalog-item" key={source.id}><div><b>{source.name}</b><small>{source.url}</small></div><b>{source.enabled?'Active':'Désactivée'}</b>
      <small>{source.last_error??(source.updated_at?'Tarifs reçus le '+new Date(source.updated_at).toLocaleDateString('fr-FR'):'En attente de tarifs')}</small>
      {admin&&source.managed!==false&&<div className="catalog-controls"><button className="button subtle" onClick={()=>setForm(source)}>Modifier la source</button>
        <button className="text-button" disabled={busy} onClick={()=>{if(window.confirm('Supprimer cette source et ses offres du catalogue ? Les devis enregistrés conservent leurs prix.'))void action('/sources/'+source.id,'DELETE');}}>Supprimer</button></div>}</article>)}
    <details className="quote-section"><summary>Format du flux fournisseur</summary><p>Publiez un document JSON avec une ligne par référence. Un flux valide remplace les offres précédentes de ce fournisseur.</p>
      <pre className="feed-example">{JSON.stringify({market:'BF',currency:'XOF',products:[{symbol:'ACCESSORY',manufacturer:'Exemple',reference:'REF-01',label:'Accessoire',url:'https://fournisseur.example/article',unit_ht_xof:4500,price_date:'2026-01-15'}]},null,2)}</pre></details>
  </section>;
}
