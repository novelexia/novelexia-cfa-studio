/** Isolated visual demonstration. This module is excluded from production builds. */
import {demoScene, clone, type Scene} from './scene';
import {routeScene} from './routing';
import {parseScene} from './validation';
import {products,offerKey,type Product,type SupplierSource} from './estimate';
import type {AccountUser} from './account-client';

type PreviewProvider={id:string;label:string;enabled:boolean;configured:boolean;default_model:string;models:string[];revision:number};
type PreviewState={manualProducts?:Product[];supplierSources?:SupplierSource[];signedIn:boolean;users:AccountUser[];projects:Array<{scene:Scene;revision:number;updated_at:string}>;providers:PreviewProvider[];ai:{enabled:boolean;provider:string;model:string;revision:number}};
const KEY='novelexia-cfa-visual-demo-v03';
const originalFetch=window.fetch.bind(window);
function initial():PreviewState {
 const now=new Date().toISOString();
 return {signedIn:true,users:[{id:'demo-admin',email:'demo@novelexia.example',display_name:'Atelier Novelexia',role:'admin',active:true,status:'active',created_at:now},{id:'demo-engineer',email:'etudes@example.invalid',display_name:'Ingénieur de démonstration',role:'member',active:true,status:'active',created_at:now}],projects:[{scene:routeScene(demoScene(),0),revision:1,updated_at:now}],providers:[{id:'openai',label:'OpenAI',enabled:false,configured:false,default_model:'gpt-5.4-mini',models:['gpt-5.4-mini','gpt-5.4'],revision:0},{id:'openrouter',label:'OpenRouter',enabled:false,configured:false,default_model:'openai/gpt-5.4-mini',models:['openai/gpt-5.4-mini','anthropic/claude-sonnet-4.6'],revision:0}],ai:{enabled:false,provider:'openai',model:'gpt-5.4-mini',revision:0}};
}
let state=initial();
try{const saved=JSON.parse(localStorage.getItem(KEY)||'null');if(saved&&Array.isArray(saved.users)&&Array.isArray(saved.projects)&&Array.isArray(saved.providers)&&saved.ai)state=saved;}catch{/* A corrupt isolated demo store can be reset safely. */}
function persist(snapshot=state){
 try{localStorage.setItem(KEY,JSON.stringify(snapshot));return true;}
 catch{return false;}
}
function response(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});}
function fail(message:string,status=400){return response({error:{code:'DEMO_MODE',message}},status);}
function session(){return {user:state.signedIn?state.users[0]:null,csrf_token:state.signedIn?'isolated-preview-token':null,preview:true};}
function settings(){return {...state.ai,providers:state.providers,ready:false,max_requests_per_minute:4};}
export function installPreviewAPI(){
 document.documentElement.dataset.visualPreview='true';
 window.fetch=async (input:RequestInfo|URL,init:RequestInit={})=>{
  const url=new URL(input instanceof Request?input.url:String(input),window.location.origin);
  if(url.origin!==window.location.origin||!url.pathname.startsWith('/api/'))return originalFetch(input,init);
  if(init.signal?.aborted)throw new DOMException('Aborted','AbortError');
  const method=(init.method||(input instanceof Request?input.method:'GET')).toUpperCase(),path=url.pathname;
  let body:Record<string,unknown>={};
  try{if(typeof init.body==='string')body=JSON.parse(init.body);}catch{return fail('Données invalides.');}
  if(path==='/api/account/me'&&method==='GET')return response(session());
  if(path==='/api/account/demo'&&method==='POST'){state.signedIn=true;persist();return response(session());}
  if(path==='/api/account/login'||path==='/api/account/activate')return fail('Cette démonstration utilise uniquement une session fictive. Aucun mot de passe réel ne doit être saisi.');
  if(!state.signedIn)return fail('Ouvrez la session de démonstration.',401);
  if(path==='/api/account/logout'){state.signedIn=false;persist();return response({ok:true});}
  if(path==='/api/account/me'&&method==='PATCH'){state.users[0].display_name=String(body.display_name||'Atelier Novelexia').slice(0,100);persist();return response(session());}
  if(path==='/api/account/password')return fail('Le changement de mot de passe est disponible sur le serveur de production.');
  if(path==='/api/runtime')return response({cad_backend_configured:false,preview:true});
  if(path.startsWith('/api/equipment/')){
   const sources=state.supplierSources??[],manual=state.manualProducts??[];
   const next={...state};
   if(path==='/api/equipment/catalog/products' && (method==='PUT'||method==='POST')){
    const p={...body,basis:'manual',source_id:'manual',source_name:'Catalogue atelier'} as Product;
    if(method==='POST'&&manual.some(old=>offerKey(old)===offerKey(p)))return fail('Cette référence existe déjà. Utilisez « Saisir un prix atelier ».',409);
    next.manualProducts=[...manual.filter(old=>offerKey(old)!==offerKey(p)),p];
   }else if((path==='/api/equipment/sources'&&method==='POST')||(path.startsWith('/api/equipment/sources/')&&method==='PUT')){
    if(method==='POST'&&sources.length>=12)return fail('La liste accepte douze flux fournisseur.',422);
    const id=method==='PUT'?path.split('/').at(-1)!:crypto.randomUUID();
    if(sources.some(s=>s.id!==id&&s.url===body.url))return fail('Ce flux figure déjà dans les sources.',409);
    next.supplierSources=[...sources.filter(s=>s.id!==id),{id,name:String(body.name),url:String(body.url),enabled:body.enabled===true}];
   }else if(path.startsWith('/api/equipment/sources/')&&method==='DELETE'){
    next.supplierSources=sources.filter(s=>s.id!==path.split('/').at(-1));
   }else if(path!=='/api/equipment/catalog'||method!=='GET')return fail('Actualisation disponible sur le serveur du studio.',501);
   if(method!=='GET'){if(!persist(next))return fail('Stockage du navigateur indisponible.',507);state=next;}
   const local=state.manualProducts??[];
   const base=products.filter(p=>!local.some(m=>m.symbol===p.symbol&&m.manufacturer===p.manufacturer&&m.reference===p.reference));
   return response({products:[...base,...local],sources:state.supplierSources??[],messages:[],updated_at:null});
  }
  if(path==='/api/projects'){
   const id=url.searchParams.get('id');
   if(method==='GET'&&id){const project=state.projects.find(p=>p.scene.project_id===id);return project?response(project):fail('Projet introuvable.',404);}
   if(method==='GET')return response({projects:state.projects.map(p=>({project_id:p.scene.project_id,name:p.scene.name,revision:p.revision,updated_at:p.updated_at}))});
   if(method==='POST'){
    try{
     const scene=parseScene(body.scene), existing=state.projects.find(p=>p.scene.project_id===scene.project_id);
     if((existing?.revision||0)!==body.expected_revision)return fail('Le projet a été modifié. Rouvrez la dernière version avant d’enregistrer.',409);
     const item={scene:clone(scene),revision:(existing?.revision||0)+1,updated_at:new Date().toISOString()};
     const next={...state,projects:[item,...state.projects.filter(p=>p.scene.project_id!==scene.project_id)]};
     if(!persist(next))return fail('Stockage du navigateur indisponible. Exportez le projet complet en JSON pour conserver vos plans.',507);
     state=next;
     return response({revision:item.revision,project_id:scene.project_id});
    }catch(e){return fail(e instanceof Error?e.message:'Projet invalide.');}
   }
  }
  if(path==='/api/admin/overview')return response({users:state.users.length,active_users:state.users.filter(u=>u.active).length,projects:state.projects.length,providers_configured:0});
  if(path==='/api/admin/users'&&method==='GET')return response({users:state.users});
  if(path==='/api/admin/users'&&method==='POST'){
   const email=String(body.email||'');if(state.users.some(u=>u.email===email))return fail('Cette adresse existe déjà.');
   const user:AccountUser={id:'demo-'+crypto.randomUUID(),email,display_name:String(body.display_name||'Compte invité'),role:body.role==='admin'?'admin':'member',active:false,status:'invited',created_at:new Date().toISOString()};state.users.push(user);persist();return response({user,activation_url:'https://cfa-studio.novelexia.com/activate?token=DEMONSTRATION_NON_VALIDE',expires_at:Math.floor(Date.now()/1000)+86400},201);
  }
  if(path.startsWith('/api/admin/users/')){
   const id=decodeURIComponent(path.split('/')[4]),user=state.users.find(u=>u.id===id);if(!user)return fail('Compte introuvable.',404);
   if(path.endsWith('/invitation'))return response({activation_url:'https://cfa-studio.novelexia.com/activate?token=DEMONSTRATION_NON_VALIDE',expires_at:Math.floor(Date.now()/1000)+86400});
   if(id==='demo-admin')return fail('La session principale de démonstration reste administrateur.');
   if(method==='PATCH'){if(typeof body.active==='boolean'){user.active=body.active;user.status=body.active?'active':'disabled';}if(body.role==='admin'||body.role==='member')user.role=body.role;persist();return response({user});}
  }
  if(path==='/api/admin/providers')return response({providers:state.providers});
  if(path.startsWith('/api/admin/providers/')&&method==='PATCH'){
   const provider=state.providers.find(p=>p.id===path.split('/').pop());if(!provider)return fail('Fournisseur inconnu.',404);
   const models=Array.isArray(body.models)?body.models.filter(v=>typeof v==='string'&&v.trim()).slice(0,30) as string[]:provider.models;
   const model=String(body.default_model||provider.default_model);if(!models.length||!models.includes(model))return fail('Le modèle par défaut doit appartenir à la liste.');
   Object.assign(provider,{models,default_model:model,enabled:body.enabled===true,configured:false,revision:provider.revision+1});
   if(state.ai.provider===provider.id&&!models.includes(state.ai.model))state.ai.model=model;state.ai.revision++;persist();return response({provider});
  }
  if(path==='/api/ai/settings'){
   if(method==='PATCH'){const selected=state.providers.find(p=>p.id===(body.provider||state.ai.provider));if(!selected)return fail('Fournisseur inconnu.');if(body.provider&&state.ai.provider!==body.provider){state.ai.provider=selected.id;state.ai.model=selected.default_model;}if(typeof body.enabled==='boolean')state.ai.enabled=body.enabled;if(typeof body.model==='string'){if(!selected.models.includes(body.model))return fail('Modèle non autorisé.');state.ai.model=body.model;}state.ai.revision++;persist();}return response(settings());
  }
  if(path.startsWith('/api/ai/'))return fail('Aucun fournisseur réel n’est connecté à cette démonstration. La comparaison locale est disponible dans le panneau.',503);
  return fail('Cette opération nécessite le serveur d’ingénierie. Utilisez les fonctions de démonstration disponibles.',501);
 };
}
