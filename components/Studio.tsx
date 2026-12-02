'use client';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {MousePointer2,Hand,Square,DoorOpen,Route,Ruler,Undo2,Redo2,Upload,Download,Save,FolderOpen,Plus,Layers3,Eye,EyeOff,WandSparkles,SlidersHorizontal,ChevronDown,ChevronRight,Check,CheckCheck,Info,ShieldCheck,PanelRightClose,PanelRightOpen,Maximize2,Minimize2,Sparkles,Search,FileJson,FileSpreadsheet,FileBox,GitBranch,X,Building2,Workflow,Settings2,CircleHelp,CheckCircle2,LoaderCircle,Table2,ScanLine,MapPin,Network,Camera,Flame,LockKeyhole,Radio,Volume2,Cpu,Monitor,Phone,Trash2,Lightbulb,Armchair,PanelTop,FileText,Calculator} from 'lucide-react';
import PlanCanvas,{type Selection,type Tool} from './PlanCanvas';
import Inspector from './Inspector';
import AIPanel from './AIPanel';
import EstimatePanel from './EstimatePanel';
import {useAccount} from './AccountGate';
import AccountMenu from './AccountMenu';
import './study-entry.css';
import {accountFetch,sessionFetch} from '@/lib/account-client';
import {CATALOG,LOTS,ROOM_TYPES,DEFAULT_RULES,area,blankLevel,clone,demoScene,deviceAt,generate,point,uid,type Scene,type Level,type Lot,type Rules,type Point3} from '@/lib/scene';
import {calibrateLevel,cableSummary,metricFactor} from '@/lib/architecture';
import {routeScene,calculateWiring,updateWiring,hasWiring} from '@/lib/routing';
import {parseScene} from '@/lib/validation';
import {importReviewDxf} from '@/lib/dxf-import';
import {download,reviewDxf,scheduleCsv} from '@/lib/export';
const ORDER=Object.keys(LOTS) as Lot[];
const ICONS:Record<Lot,typeof Camera>={VDI:Network,SSI:Flame,CCTV:Camera,CTRL_ACCES:LockKeyhole,INTRUSION:Radio,SONO:Volume2,GTB:Cpu,AV:Monitor,INTERPHONIE:Phone,ECLAIRAGE:Lightbulb};
const TOOL_INFO:Array<{id:Tool;label:string;icon:typeof Camera;key?:string}>=[{id:'select',label:'Sélection',icon:MousePointer2,key:'V'},{id:'pan',label:'Déplacer',icon:Hand,key:'H'},{id:'wall',label:'Mur',icon:ScanLine},{id:'room',label:'Local',icon:Square},{id:'door',label:'Porte',icon:DoorOpen},{id:'window',label:'Fenêtre',icon:PanelTop},{id:'furniture',label:'Mobilier',icon:Armchair},{id:'tray',label:'Chemin',icon:Route},{id:'calibrate',label:'Calibrer',icon:Ruler},{id:'measure',label:'Mesurer',icon:Ruler}];
type Modal='new'|'projects'|'import'|'export'|'rules'|'calibrate'|'level'|'review'|'about'|'quote'|null;
type CloudProject={project_id:string;name:string;revision:number;updated_at:string};

type LevelFields = {name:string;elevation:string;ceiling:string};
function LevelInputs({value,onChange}:{value:LevelFields;onChange:(value:LevelFields)=>void}) {
 return <>
  <label className="field"><span>Nom du niveau</span><input maxLength={96} value={value.name} onChange={e=>onChange({...value,name:e.target.value})}/></label>
  <div className="field-grid">
   <label className="field"><span>Élévation (m)</span><input type="number" step="any" value={value.elevation} onChange={e=>onChange({...value,elevation:e.target.value})}/></label>
   <label className="field"><span>Hauteur sous plafond (m)</span><input type="number" min="1" max="30" step="any" value={value.ceiling} onChange={e=>onChange({...value,ceiling:e.target.value})}/></label>
  </div>
 </>;
}
function createLevel(values:LevelFields, levels:Level[]) {
 const name=values.name.trim(), elevation=Number(values.elevation), ceiling=Number(values.ceiling);
 if(!name || name.length>96 || levels.some(l=>l.level_id===name)) throw Error('Choisissez un nom de niveau unique.');
 if(levels.length>=20) throw Error('Un projet peut contenir au maximum 20 niveaux.');
 if(!values.elevation.trim() || !Number.isFinite(elevation) || Math.abs(elevation)>1000 ||
    !Number.isFinite(ceiling) || ceiling<1 || ceiling>30) throw Error('Vérifiez l’élévation et la hauteur sous plafond.');
 return {...blankLevel(name,elevation),default_ceiling_height:ceiling};
}

function ModalView({title,children,close,busy}:{title:string;children:ReactNode;close:()=>void;busy:boolean}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{ref.current?.showModal();},[]);return <dialog ref={ref} className="studio-dialog" onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===ref.current)close();}}><div className="dialog-head"><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Fermer"><X size={20}/></button></div><div className="dialog-content" inert={busy}>{children}</div></dialog>;}
function CheckToggle({label,checked,onChange}:{label:string;checked:boolean;onChange:()=>void}){return <label className="check-row"><input type="checkbox" checked={checked} onChange={onChange}/><span>{label}</span></label>;}
type ApiResponse={error?:string|{message:string};detail?:string;projects:CloudProject[];scene:Scene;level:Level;revision:number;cad_backend_configured:boolean};
async function jsonResponse(response:Response):Promise<ApiResponse>{const body=await response.json() as ApiResponse;if(!response.ok)throw Error(typeof body.error==='string'?body.error:body.error?.message||body.detail||'Opération impossible.');return body;}
export default function Studio(){
 const {user,preview}=useAccount();
 const DRAFT_KEY=`novelexia-cfa-studio-v03-${user.id}`;
 const [previewScene,setPreviewScene]=useState<Scene|null>(null),[widePanel,setWidePanel]=useState(false);
 const [scene,setScene]=useState<Scene>(()=>routeScene(demoScene(),0)),[index,setIndex]=useState(0),[selection,setSelection]=useState<Selection>(null),[tool,setTool]=useState<Tool>('select'),[selectedLots,setSelectedLots]=useState<Lot[]>(['VDI','SSI','CCTV','CTRL_ACCES']),[hidden,setHidden]=useState<Lot[]>([]),[activeLot,setActiveLot]=useState<Lot>('CCTV'),[coverage,setCoverage]=useState(true),[cables,setCables]=useState(false),[labels,setLabels]=useState(false),[snap,setSnap]=useState(true),[rightTab,setRightTab]=useState<'properties'|'ai'>('ai'),[viewTab,setViewTab]=useState<'plan'|'schedule'>('plan'),[modal,setModal]=useState<Modal>(null),[fitToken,setFitToken]=useState(0),[revision,setRevision]=useState(0),[savedRevision,setSavedRevision]=useState(0),[cloudVersion,setCloudVersion]=useState(0),[message,setMessage]=useState(''),[busy,setBusy]=useState(''),[backend,setBackend]=useState(false),[hydrated,setHydrated]=useState(false),[search,setSearch]=useState(''),[newName,setNewName]=useState('Nouveau projet CFA'),[symbol,setSymbol]=useState('DOME'),[projects,setProjects]=useState<CloudProject[]>([]),[importFile,setImportFile]=useState<File|null>(null),[pdfPage,setPdfPage]=useState(1),[rules,setRules]=useState<Rules>(clone(DEFAULT_RULES)),[calibration,setCalibration]=useState<{a:Point3;b:Point3;distance:string}|null>(null),[newLevel,setNewLevel]=useState({name:'R+1',elevation:'3',ceiling:'2.8'}),[modalError,setModalError]=useState('');
 const [overlay,setOverlay]=useState(true);
 const [inspectorOpen,setInspectorOpen]=useState(true);
 const transferToggleFocus=useRef(false);
 const focusInspectorToggle=useCallback((button:HTMLButtonElement|null)=>{
  if(button&&transferToggleFocus.current){
   transferToggleFocus.current=false;
   button.focus();
  }
 },[]);
 const [importTarget,setImportTarget]=useState<string|null>(null);
 const previewPlan=useCallback((value:Scene|null)=>{
  setPreviewScene(value);
  if(value)setViewTab('plan');
 },[]);
 const taskLock=useRef(false),draftSuspended=useRef(false);
 const history=useRef<Scene[]>([]),future=useRef<Scene[]>([]),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const level=scene.levels[index]||scene.levels[0];
 const displayLevel=previewScene?.levels[index]||level;
 const notify=useCallback((m:string)=>{setMessage(m);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setMessage(''),6500);},[]);
 useEffect(()=>{let alive=true;const ac=new AbortController();async function restore(){try{const params=new URLSearchParams(window.location.search),id=params.get('project');if(id){setBusy('Ouverture du projet');taskLock.current=true;const data=await sessionFetch('/api/projects?id='+encodeURIComponent(id),{signal:ac.signal}).then(jsonResponse);if(alive){setScene(parseScene(data.scene));setCloudVersion(data.revision);}}else if(params.get('new')==='1'){setScene({schema_version:'0.1',project_id:uid('proj'),name:'Nouveau projet CFA',scale_px_per_meter:50,coordinate_system:'metres_x_right_y_down_z_up',rules:clone(DEFAULT_RULES),levels:[blankLevel()]});}else{const raw=localStorage.getItem(DRAFT_KEY);if(raw){const parsed=JSON.parse(raw);setScene(parseScene(parsed.scene));setCloudVersion(parsed.cloudVersion||0);}}}catch(e){if(alive){draftSuspended.current=true;notify(e instanceof Error?e.message:'Le brouillon ne peut pas être ouvert. Il est conservé.');}}finally{if(alive){setHydrated(true);setBusy('');taskLock.current=false;}}}void restore();sessionFetch('/api/runtime',{signal:ac.signal}).then(jsonResponse).then(r=>{if(alive)setBackend(r.cad_backend_configured);}).catch(()=>{});return()=>{alive=false;ac.abort();if(toastTimer.current)clearTimeout(toastTimer.current);};},[user.id]);
 useEffect(()=>{if(!hydrated||draftSuspended.current)return;try{localStorage.setItem(DRAFT_KEY,JSON.stringify({scene,cloudVersion}));}catch{notify('Le stockage local est plein. Enregistrez le projet ou exportez son JSON.');}},[scene,cloudVersion,hydrated,notify]);
 function commit(next:Scene,record=true){setPreviewScene(null);if(next.project_id!==scene.project_id){history.current=[];future.current=[];}else if(record){history.current.push(clone(scene));if(history.current.length>30)history.current.shift();future.current=[];}setScene(next);setRevision(r=>r+1);}
 const edit=(fn:(s:Scene)=>void)=>{
  try{const next=clone(scene);fn(next);commit(next);}
  catch(error){notify(error instanceof Error?error.message:'La modification n’a pas pu être appliquée.');}
 };
 function setMode(t:Tool){
  if(t==='measure'&&!level.calibrated){t='calibrate';notify('Sélectionnez d’abord une cote connue pour mesurer en mètres.');}
  setTool(t);setSelection(null);setViewTab('plan');
 }
 function undo(){setPreviewScene(null);const previous=history.current.pop();if(!previous)return;future.current.push(clone(scene));setScene(previous);setIndex(Math.min(index,previous.levels.length-1));setSelection(null);setRevision(r=>r+1);}
 function redo(){setPreviewScene(null);const next=future.current.pop();if(!next)return;history.current.push(clone(scene));setScene(next);setIndex(Math.min(index,next.levels.length-1));setSelection(null);setRevision(r=>r+1);}
 function remove(){if(!selection)return;edit(s=>{const l=s.levels[index];if(selection.kind==='device')l.devices=l.devices.filter(d=>d.id!==selection.id);else if(selection.kind==='room'){l.architecture.rooms=l.architecture.rooms.filter(r=>r.id!==selection.id);l.devices.forEach(d=>{if(d.room_id===selection.id)d.room_id=null;});}else if(selection.kind==='wall')l.architecture.walls=l.architecture.walls.filter(w=>w.id!==selection.id);else if(selection.kind==='door')l.architecture.doors=l.architecture.doors.filter(d=>d.id!==selection.id);else if(selection.kind==='window')l.architecture.windows=l.architecture.windows?.filter(o=>o.id!==selection.id);else if(selection.kind==='furniture')l.architecture.furniture=l.architecture.furniture?.filter(o=>o.id!==selection.id);else l.cable_trays=l.cable_trays.filter(t=>t.id!==selection.id);if(selection.kind!=='device'&&selection.kind!=='tray')l.reviewed=false;updateWiring(s,index);});setSelection(null);}
 useEffect(()=>{function key(e:KeyboardEvent){if(taskLock.current)return;if((e.target as HTMLElement).closest('input,textarea,select,dialog'))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}else if(e.key==='Escape'){setMode('select');setSelection(null);}else if(e.key.toLowerCase()==='v')setMode('select');else if(e.key.toLowerCase()==='h')setMode('pan');else if(e.key==='Delete')remove();}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);});
 async function task(name:string,fn:()=>Promise<void>){if(taskLock.current)return;taskLock.current=true;setBusy(name);setModalError('');try{await fn();}catch(e){const msg=e instanceof Error?e.message:'Opération impossible.';setModalError(msg);notify(msg);}finally{taskLock.current=false;setBusy('');}}
 function resetHistory(){history.current=[];future.current=[];}
 function openModal(m:Modal){
  if(m==='import'||m==='level'){
   let n=1;
   while(scene.levels.some(l=>l.level_id==='R+'+n))n++;
   setNewLevel({name:'R+'+n,elevation:String(Math.max(...scene.levels.map(l=>l.elevation_z))+3),ceiling:String(level.default_ceiling_height)});
   setImportTarget(level.level_id);
   setImportFile(null);
   setPdfPage(1);
  }
  setModalError('');setModal(m);if(m==='rules')setRules(clone(scene.rules));if(m==='projects'){setProjects([]);void task('Chargement',async()=>{const data=await sessionFetch('/api/projects',{cache:'no-store'}).then(jsonResponse);setProjects(data.projects);});}}
 function engine(op:string,body:unknown,raw:true):Promise<Blob>;
 function engine(op:string,body:unknown,raw?:false):Promise<Scene & ApiResponse>;
 async function engine(op:string,body:unknown,raw=false):Promise<Blob | (Scene & ApiResponse)>{const r=await sessionFetch(`/api/engine/${op}`,{method:'POST',...(body instanceof FormData?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});if(!r.ok)await jsonResponse(r);return raw?r.blob():r.json() as Promise<Scene & ApiResponse>;}
 function choose(s:Selection){setSelection(s);if(s?.kind==='device'){const d=level.devices.find(d=>d.id===s.id);if(d)setActiveLot(d.lot);}setRightTab('properties');}
 function onDraw(t:Tool,a:Point3,b?:Point3){if(t==='measure'&&b){if(!level.calibrated){notify('Calibrez le niveau pour mesurer en mètres.');return;}notify('Distance mesurée · '+Math.hypot(b[0]-a[0],b[1]-a[1]).toLocaleString('fr-FR',{maximumFractionDigits:2})+' m');return;}if(t==='calibrate'&&b){setCalibration({a,b,distance:''});openModal('calibrate');return;}edit(s=>{const l=s.levels[index];if(t==='place'){const d=deviceAt(l,symbol,a[0],a[1]);l.devices.push(d);setSelection({kind:'device',id:d.id});setTool('select');}else if(t==='door'){const d={id:uid('d'),position:a,width:.9,rotation_deg:0,is_exit:false,controlled:false,exterior:false};l.architecture.doors.push(d);l.reviewed=false;setSelection({kind:'door',id:d.id});setTool('select'); }else if(b&&(t==='window'||t==='furniture')){
    const dx=b[0]-a[0],dy=b[1]-a[1],position=point((a[0]+b[0])/2,(a[1]+b[1])/2,l.elevation_z),id=uid(t);
    if(t==='window')(l.architecture.windows??=[]).push({id,position,width:Math.hypot(dx,dy),rotation_deg:(Math.atan2(dy,dx)*180/Math.PI+360)%360});
    else (l.architecture.furniture??=[]).push({id,position,width:Math.max(.05,Math.abs(dx)),depth:Math.max(.05,Math.abs(dy)),rotation_deg:0,kind:'table',label:'Table'});
    l.reviewed=false;setSelection({kind:t,id});setTool('select');setRightTab('properties');
   }else if(b&&t==='wall'){l.architecture.walls.push({id:uid('w'),p1:a,p2:b,thickness:.18,height:l.default_ceiling_height});l.reviewed=false;}else if(b&&t==='room'){const x0=Math.min(a[0],b[0]),x1=Math.max(a[0],b[0]),y0=Math.min(a[1],b[1]),y1=Math.max(a[1],b[1]);if(x1-x0<.1||y1-y0<.1)return;const r={id:uid('r'),name:`Local ${l.architecture.rooms.length+1}`,type:'UNASSIGNED',polygon:[point(x0,y0,l.elevation_z),point(x1,y0,l.elevation_z),point(x1,y1,l.elevation_z),point(x0,y1,l.elevation_z)],ceiling_height:l.default_ceiling_height};l.architecture.rooms.push(r);l.reviewed=false;setSelection({kind:'room',id:r.id});setTool('select');setRightTab('properties');}else if(b&&t==='tray')l.cable_trays.push({id:uid('ct'),points:[[a[0],a[1],l.elevation_z+l.default_ceiling_height-.05],[b[0],b[1],l.elevation_z+l.default_ceiling_height-.05]],width_mm:300});updateWiring(s,index);});}
 async function generateImplantation(){await task('Génération',async()=>{if(!selectedLots.length)throw Error('Sélectionnez au moins un lot.');if(!level.reviewed||!level.calibrated){openModal('review');return;}if(level.devices.some(d=>d.generated&&selectedLots.includes(d.lot))&&!window.confirm('Régénérer les lots sélectionnés ? Leurs équipements automatiques, même ajustés, seront remplacés. Les équipements manuels seront conservés.'))return;const next=backend?await engine('generate',{scene,level_id:level.level_id,lots:selectedLots}):routeScene(generate(scene,index,selectedLots),index);commit(parseScene(next));setSelection(null);setCables(true);notify('Implantation générée. '+cableSummary(next.levels[index]));});}
 async function route(){if(!level.calibrated){if(level.scale_hint)useScaleHint();else setMode('calibrate');notify('Indiquez une distance réelle pour calculer les longueurs de câbles.');return;}await task('Calcul des liaisons',async()=>{const next=backend?await engine('route',{scene,level_id:level.level_id}):routeScene(scene,index);commit(parseScene(next));setCables(true);notify(cableSummary(next.levels[index]));});}
 async function persistProject(){const copy=clone(scene);if(copy.project_id==='demo-tertiaire')copy.project_id=uid('proj');const data=await sessionFetch('/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scene:copy,expected_revision:copy.project_id!==scene.project_id?0:cloudVersion})}).then(jsonResponse);setScene(copy);if(copy.project_id!==scene.project_id)resetHistory();setCloudVersion(data.revision);setSavedRevision(revision);return copy.project_id;}
 async function save(){await task('Enregistrement',async()=>{await persistProject();notify('Projet enregistré dans votre espace.');});}
 async function openStudies(){await task('Ouverture des études',async()=>{const id=cloudVersion>0&&revision===savedRevision&&scene.project_id!=='demo-tertiaire'?scene.project_id:await persistProject();window.location.assign('/etudes?'+new URLSearchParams({project:id,lots:selectedLots.join(',')}));});}
 function useScaleHint(){
  const hint=level.calibration_reference??level.scale_hint;if(!hint)return;
  setCalibration({a:hint.start,b:hint.end,distance:String(hint.metres)});openModal('calibrate');
 }
 async function exportDocument(format:'pdf'|'schedule'|'quote'|'xlsx'){
  await task('Préparation du document',async()=>{
   let blob:Blob;
   if(backend)blob=await engine('export/'+format,{scene,overlay},true);
   else if(format!=='xlsx'){const {previewPdf}=await import('../lib/preview-pdf');blob=await previewPdf(scene,format,overlay);}
   else throw Error('Le classeur Excel nécessite le moteur CAO.');
   download(blob,{pdf:'CFA-plans-implantation.pdf',schedule:'CFA-nomenclature.pdf',quote:'CFA-devis-XOF.pdf',xlsx:'CFA-nomenclature.xlsx'}[format]);
  });
 }
 async function importPlan(){
  await task('Import',async()=>{
   if(!importFile)throw Error('Sélectionnez un fichier.');
   if(importFile.size>25*1024*1024 || !importFile.size)throw Error('Choisissez un fichier de 1 octet à 25 Mo.');
   const ext=importFile.name.split('.').pop()?.toLowerCase();
   if(ext==='json'){
    const project=parseScene(JSON.parse(await importFile.text()));
    resetHistory();commit(project,false);setIndex(0);setCloudVersion(0);setSelection(null);setFitToken(t=>t+1);setModal(null);
    notify('Projet JSON ouvert.');
    return;
   }
   if(!['pdf','dxf','dwg'].includes(ext||''))throw Error('Choisissez un PDF, un DXF, un DWG ou un projet JSON.');
   if(ext==='pdf' && (!Number.isInteger(pdfPage)||pdfPage<1||pdfPage>1000))throw Error('Choisissez une page PDF entre 1 et 1 000.');
   const destination=importTarget===null ? createLevel(newLevel,scene.levels) : scene.levels.find(l=>l.level_id===importTarget);
   if(!destination)throw Error('Sélectionnez le niveau de destination.');
   const {architecture,devices,cable_trays,source,base_image}=destination;
   if((source||base_image||devices.length||cable_trays.length||architecture.walls.length||architecture.rooms.length||architecture.doors.length||architecture.windows?.length||architecture.furniture?.length)
      && !window.confirm(`Remplacer le plan et les équipements du niveau ${destination.level_id} ?`))return;

   let imported:Level, notes:string[]=[];
   if(!preview){
    const form=new FormData();
    form.append('file',importFile);
    form.append('page',String(pdfPage));
    const result=await accountFetch<{level:Level;notes:string[]}>('/api/engine/import',{method:'POST',body:form});
    imported=result.level;
    notes=result.notes;
   }else if(ext==='pdf' && import.meta.env.VITE_VISUAL_PREVIEW==='1'){
    const {importLocalPdf}=await import('@/lib/pdf-reference');
    imported=await importLocalPdf(importFile,pdfPage);
    notes=['Fond de plan importé dans ce navigateur. Calibrez le niveau avec une cote connue.'];
   }else if(ext==='dxf'){
    imported=importReviewDxf(await importFile.text(),importFile.name);
   }else{
    throw Error('Le DWG nécessite le convertisseur ODA du serveur CAO. Importez un PDF ou un DXF dans la démonstration.');
   }
   const dz=destination.elevation_z-imported.elevation_z;
   const translate=(p:Point3)=>{p[2]+=dz;};
   imported.level_id=destination.level_id;
   imported.elevation_z=destination.elevation_z;
   imported.default_ceiling_height=destination.default_ceiling_height;
   imported.lighting_control=destination.lighting_control??'switch';
   imported.wired_lighting=destination.wired_lighting??false;
   imported.ai_profile=destination.ai_profile??'auto';
   imported.ai_note=destination.ai_note??'';
   if(preview)imported.reference_name=importFile.name;
   imported.architecture.walls.forEach(w=>{translate(w.p1);translate(w.p2);w.height=destination.default_ceiling_height;});
   imported.architecture.rooms.forEach(r=>{r.polygon.forEach(translate);r.ceiling_height=destination.default_ceiling_height;});
   imported.architecture.doors.forEach(d=>translate(d.position));
   [...imported.architecture.windows??[],...imported.architecture.furniture??[]].forEach(o=>translate(o.position));
   for(const ref of [imported.scale_hint,imported.calibration_reference])if(ref){translate(ref.start);translate(ref.end);}
   imported.cable_trays.forEach(t=>t.points.forEach(translate));
   imported.devices.forEach(d=>{d.position.z+=dz;d.cable.route.forEach(translate);d.cable.override?.via.forEach(translate);});

   const next=clone(scene);
   const targetIndex=importTarget===null?next.levels.length:next.levels.findIndex(l=>l.level_id===importTarget);
   next.levels[targetIndex]=imported;
   if(next.project_id==='demo-tertiaire')next.project_id=uid('proj');
   commit(parseScene(next));setIndex(targetIndex);setSelection(null);setMode('select');setFitToken(t=>t+1);setModal(null);
   if(ext==='pdf')setRightTab('ai');
   notify([`Plan importé sur ${imported.level_id}.`,...notes].join(' '));
  });
 }
 function calibrate(){if(!calibration)return;const dist=Number(calibration.distance),length=Math.hypot(calibration.b[0]-calibration.a[0],calibration.b[1]-calibration.a[1]);if(!Number.isFinite(dist)||dist<=0||dist>10000||length<=0){setModalError('Entrez une distance réelle positive.');return;}try {
   const next=clone(scene),floor=next.levels[index],wired=hasWiring(floor);
   calibrateLevel(floor,dist/length,{a:calibration.a,b:calibration.b,metres:dist});
   if(wired)calculateWiring(next,index,false);
   commit(parseScene(next));
  } catch(error){setModalError(error instanceof Error?error.message:'Cote invalide.');return;}setTool('select');setModal(null);setFitToken(t=>t+1);notify('Échelle calibrée. Vérifiez la géométrie du niveau.');}
 const counts=Object.fromEntries(ORDER.map(k=>[k,displayLevel.devices.filter(d=>d.lot===k).length])),cableLength=displayLevel.devices.reduce((a,d)=>a+(d.cable.calc_length_m??0),0),checks=displayLevel.devices.filter(d=>d.cable.type&&d.cable.status!=='estimated').length,roomArea=displayLevel.architecture.rooms.reduce((a,r)=>a+area(r.polygon),0),tableDevices=level.devices.filter(d=>`${d.id} ${CATALOG[d.symbol_code].label} ${LOTS[d.lot].name}`.toLowerCase().includes(search.toLowerCase()));
 const toolHint:Record<Tool,string>={select:'Sélectionnez un équipement. Glissez pour ajuster sa position.',pan:'Glissez pour déplacer le plan. Zoomez avec Ctrl ou ⌘ + molette.',wall:'Cliquez les deux extrémités du mur.',room:'Cliquez deux coins opposés, puis choisissez l’usage du local.',door:'Placez la porte dans une ouverture existante ; ajustez son orientation.',window:'Cliquez les deux extrémités de la fenêtre.',furniture:'Cliquez deux coins opposés de l’objet, puis choisissez son type.',tray:'Cliquez les extrémités d’un segment. Reliez les segments aux intersections.',calibrate:'Cliquez deux points dont vous connaissez la distance réelle.',measure:'Cliquez les deux extrémités de la distance à mesurer.',place:`Cliquez pour placer : ${CATALOG[symbol].label}.`};
 const toggleLabel=inspectorOpen?'Masquer le panneau de droite':'Afficher le panneau de droite';
 const inspectorToggle=<button type="button" className="inspector-toggle" ref={focusInspectorToggle}
  aria-label={toggleLabel} title={toggleLabel} aria-controls="studio-inspector" aria-expanded={inspectorOpen}
  onClick={()=>{transferToggleFocus.current=true;setInspectorOpen(open=>!open);}}>
  {inspectorOpen?<PanelRightClose size={17}/>:<><PanelRightOpen size={17}/><span>Afficher le panneau</span></>}
 </button>;
 return <div className={`studio-shell ${widePanel?'panel-expanded':''} ${inspectorOpen?'':'inspector-hidden'} ${preview?'is-preview':''}`}>
  <header className="studio-header" inert={!!busy}><a href="https://novelexia.com" className="brand" aria-label="Site Novelexia"><img src="/brand/novelexia-primary-horizontal.svg" width="1390" height="220" alt="Novelexia"/></a><div className="product-label"><b>CFA <span>Studio</span></b><span>DE LA SPÉCIFICATION AU PLAN.</span></div><div className="header-project"><input aria-label="Nom du projet" value={scene.name} maxLength={100} onBlur={()=>{if(!scene.name.trim())setScene(s=>({...s,name:'Projet CFA'}));}} onChange={e=>{setScene(s=>({...s,name:e.target.value}));setRevision(r=>r+1);}}/><span>{cloudVersion>0?<><Check size={12}/>{revision===savedRevision?'Enregistré':'Modifications locales'} · v{cloudVersion}</>:<><GitBranch size={12}/>Brouillon local · v0.3</>}</span></div><div className="header-actions"><a href="/dashboard" className="icon-button" aria-label="Mes projets" title="Mes projets"><Building2 size={19}/></a><button className="icon-button" onClick={()=>openModal('projects')} title="Ouvrir un projet" aria-label="Ouvrir un projet"><FolderOpen size={19}/></button><button className="button quiet" aria-label="Enregistrer" onClick={save} disabled={!!busy}><Save size={16}/><span>Enregistrer</span></button><button className="button primary" aria-label="Exporter" onClick={()=>openModal('export')}><Download size={16}/><span>Exporter</span></button><AccountMenu compact/></div></header>{preview&&<div className="studio-preview-note"><span>DÉMONSTRATION INTERACTIVE</span> Données isolées dans ce navigateur · aucun appel IA externe <a href="/admin">Explorer l’administration <ChevronRight size={13}/></a></div>}
  <div className="studio-body" inert={!!busy}><aside className="project-sidebar" aria-label="Outils du projet" tabIndex={0}><section className="sidebar-section"><div className="section-label">ESPACE DE TRAVAIL<button className="icon-button compact" title="Nouveau projet" aria-label="Nouveau projet" onClick={()=>openModal('new')}><Plus size={17}/></button></div><div className="floor-picker"><Building2 size={18}/><select aria-label="Niveau actif" value={level.level_id} onChange={e=>{setIndex(scene.levels.findIndex(l=>l.level_id===e.target.value));setSelection(null);setTool('select');}}>{scene.levels.map(l=><option key={l.level_id}>{l.level_id}</option>)}</select><button className="icon-button compact" title="Ajouter un niveau" aria-label="Ajouter un niveau" onClick={()=>openModal('level')}><Plus size={16}/></button></div><div className="floor-summary"><span>{metricFactor(displayLevel)===null?'Surface à calibrer':(displayLevel.calibrated?'':'≈ ')+(roomArea*metricFactor(displayLevel)!**2).toFixed(0)+' m²'}</span><span>{displayLevel.architecture.rooms.length} locaux</span><span>{level.default_ceiling_height.toFixed(1)} m HSP</span></div><button className="button import-button" onClick={()=>openModal('import')}><Upload size={16}/>Importer un plan</button><button className={`geometry-state ${level.reviewed&&level.calibrated?'reviewed':''}`} onClick={()=>openModal('review')}>{level.reviewed&&level.calibrated?<ShieldCheck size={15}/>:<Info size={15}/>}<span>{level.reviewed&&level.calibrated?'Géométrie revue':'Géométrie à vérifier'}</span><ChevronRight size={14}/></button>{level.calibration_reference&&<button className="geometry-state" onClick={useScaleHint}><Ruler size={14}/><span>Cote de référence · {level.calibration_reference.metres.toLocaleString('fr-FR')} m</span></button>}{!level.calibrated&&level.scale_hint&&<button className="geometry-state" onClick={useScaleHint}><Ruler size={14}/><span>{level.scale_hint.label} · Vérifier l’échelle</span></button>}</section>
   <section className="sidebar-section lots-section"><div className="section-label">LOTS CFA <span>{selectedLots.length} sélectionnés</span></div><div className="lot-list">{ORDER.map(k=>{const Icon=ICONS[k],lot=LOTS[k];return <div className={`lot-row ${activeLot===k?'lot-active':''}`} key={k} style={{'--lot-color':lot.color} as React.CSSProperties}><input type="checkbox" aria-label={`Générer ${lot.name}`} checked={selectedLots.includes(k)} onChange={e=>setSelectedLots(v=>e.target.checked?[...v,k]:v.filter(l=>l!==k))}/><button className="lot-select" onClick={()=>setActiveLot(k)} aria-pressed={activeLot===k}><Icon size={17}/><span>{lot.name}</span></button><span className="lot-count">{counts[k]||'—'}</span><button className={`lot-eye ${hidden.includes(k)?'is-hidden':''}`} onClick={()=>setHidden(v=>v.includes(k)?v.filter(l=>l!==k):[...v,k])} aria-label={`${hidden.includes(k)?'Afficher':'Masquer'} ${lot.name}`} aria-pressed={!hidden.includes(k)}>{hidden.includes(k)?<EyeOff size={14}/>:<Eye size={14}/>}</button></div>;})}</div><button className="button primary generate-button" disabled={!!busy||!selectedLots.length} onClick={generateImplantation}>{busy==='Génération'?<LoaderCircle className="spin" size={17}/>:<WandSparkles size={17}/>}Générer l’implantation</button><button className="text-button" onClick={()=>openModal('rules')}><SlidersHorizontal size={14}/>Règles de pré-étude</button><button className="button full subtle study-entry-button" onClick={openStudies} disabled={!!busy}><FileText size={16}/><span>{cloudVersion>0&&revision===savedRevision?'Études techniques':'Enregistrer et ouvrir les études'}</span></button></section>
   <section className="sidebar-section"><div className="section-label">CALQUES & RÉSEAUX<Layers3 size={15}/></div>{level.base_image&&<CheckToggle label="Superposer au plan source" checked={overlay} onChange={()=>setOverlay(v=>!v)}/>}<CheckToggle label="Zones de couverture" checked={coverage} onChange={()=>setCoverage(v=>!v)}/><CheckToggle label="Liaisons estimées" checked={cables} onChange={()=>setCables(v=>!v)}/><CheckToggle label="Repères équipements" checked={labels} onChange={()=>setLabels(v=>!v)}/><button className="button full subtle" disabled={!!busy} onClick={route}><Workflow size={16}/>Calculer le câblage</button></section>
   <section className="sidebar-section library-section">{(selectedLots.includes('ECLAIRAGE')||activeLot==='ECLAIRAGE')&&<div className="lighting-settings"><label className="field"><span>Commande d’éclairage à générer</span><select value={level.lighting_control??'switch'} onChange={e=>edit(s=>{s.levels[index].lighting_control=e.target.value as 'switch'|'dimmer';})}><option value="switch">Marche / arrêt</option><option value="dimmer">Variation d’intensité</option></select></label><CheckToggle label="Métrer les commandes filaires" checked={!!level.wired_lighting} onChange={()=>edit(s=>{const floor=s.levels[index];floor.wired_lighting=!floor.wired_lighting;if(floor.calibrated)calculateWiring(s,index,false);})}/></div>}<div className="section-label">PLACEMENT MANUEL<BoxIcon/></div><label className="field"><span className="sr-only">Symbole</span><select value={symbol} onChange={e=>setSymbol(e.target.value)}>{ORDER.map(k=><optgroup key={k} label={LOTS[k].name}>{Object.entries(CATALOG).filter(([,v])=>v.lot===k).map(([code,v])=><option key={code} value={code}>{v.label}</option>)}</optgroup>)}</select></label><button className="button full subtle" onClick={()=>setMode('place')}><Plus size={16}/>Placer sur le plan</button></section>
   <div className="sidebar-bottom"><span className="version-chip">PHASE 1 · 2D</span><button onClick={()=>openModal('about')} className="icon-button compact" aria-label="À propos de cette version"><CircleHelp size={17}/></button></div>
  </aside>
  <main className="studio-main"><div className="workspace-heading"><div className="workspace-tabs"><button className={viewTab==='plan'?'active':''} onClick={()=>setViewTab('plan')}><Layers3 size={16}/>Implantation</button><button className={viewTab==='schedule'?'active':''} onClick={()=>setViewTab('schedule')}><Table2 size={16}/>Nomenclature</button><button onClick={()=>openModal('quote')}><Calculator size={16}/>Devis</button></div><div className="workspace-actions"><span className={`runtime-tag ${backend?'connected':''}`}>{backend?'Moteur CAO connecté':'Version de revue'}</span>{!inspectorOpen&&inspectorToggle}</div></div>
   <div className="workspace-content"><div className="drawing-toolbar"><div className="tool-group">{TOOL_INFO.map(({id,label,icon:Icon,key})=><button key={id} className={tool===id?'active':''} onClick={()=>setMode(id)} title={key?`${label} (${key})`:label} aria-label={label} aria-pressed={tool===id}><Icon size={17}/><span>{label}</span></button>)}</div><div className="tool-group history-tools"><button onClick={undo} disabled={!history.current.length} aria-label="Annuler"><Undo2 size={17}/></button><button onClick={redo} disabled={!future.current.length} aria-label="Rétablir"><Redo2 size={17}/></button></div></div>
   {viewTab==='plan'?<><div className="drawing-hint"><span>{previewScene?'Proposition affichée · comparez puis appliquez depuis le panneau IA.':toolHint[tool]}</span><label><input type="checkbox" disabled={!level.calibrated} checked={snap&&level.calibrated} onChange={e=>setSnap(e.target.checked)}/>Grille 0,25 m</label></div><PlanCanvas overlay={overlay} level={displayLevel} selection={previewScene?null:selection} onSelect={s=>{if(!previewScene)choose(s);}} onMove={(id,x,y)=>{if(previewScene)return;edit(s=>{const l=s.levels[index],d=l.devices.find(d=>d.id===id);if(d){d.position.x=x;d.position.y=y;updateWiring(s,index);}});}} onDraw={(...args)=>{if(!previewScene)onDraw(...args);}} readOnly={!!previewScene} tool={previewScene&&tool!=='pan'?'select':tool} snap={snap} hidden={hidden} coverage={coverage} cables={cables} labels={labels} activeLot={activeLot} fitToken={fitToken} demo={scene.project_id==='demo-tertiaire'}/></>:<div className="schedule-view"><div className="schedule-header"><div><span className="eyebrow">NOMENCLATURE DU NIVEAU</span><h1>{level.devices.length} équipements.</h1></div><label className="search-box"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Rechercher un équipement…" aria-label="Rechercher un équipement"/></label></div><div className="table-scroll"><table><thead><tr><th>Repère</th><th>Équipement</th><th>Lot</th><th>Pose</th><th>Câble estimé</th><th>Destination proposée</th><th/></tr></thead><tbody>{tableDevices.map(d=><tr key={d.id}><td><span className="device-tag" style={{color:LOTS[d.lot].color}}>{d.id}</span></td><td>{CATALOG[d.symbol_code].label}</td><td>{LOTS[d.lot].short}</td><td>{d.mounting_height.toFixed(2)} m</td><td>{!d.cable.type?'—':d.cable.calc_length_m===null?'À calculer':d.cable.calc_length_m.toFixed(1)+' m'}</td><td>{d.cable.target_control??d.cable.target_rack??(d.cable.type?'À affecter':'—')}</td><td><button className="icon-button compact" onClick={()=>{choose({kind:'device',id:d.id});setViewTab('plan');}} aria-label={`Voir ${d.id}`}><MapPin size={15}/></button></td></tr>)}</tbody></table>{!tableDevices.length&&<p className="empty-state">Aucun équipement pour cette recherche.</p>}</div><p className="micro-note">Les quantités et longueurs sont des estimations de pré-étude.</p></div>}
   </div>
   <div className="workspace-summary"><div><span>ÉQUIPEMENTS</span><strong>{displayLevel.devices.length}<small>{previewScene?'proposés':'sur le niveau'}</small></strong></div><div><span>LOCAUX QUALIFIÉS</span><strong>{displayLevel.architecture.rooms.filter(r=>r.type!=='UNASSIGNED').length}<small>/ {displayLevel.architecture.rooms.length}</small></strong></div><div><span>CÂBLES ESTIMÉS</span><strong>{cableLength?cableLength.toFixed(0):'—'}<small>m</small></strong></div><div><span>POINTS À REVOIR</span><strong className={checks?'text-orange':''}>{checks}<small>liaisons</small></strong></div></div>
   <div className="workspace-foot"><span><ShieldCheck size={13}/>Pré-étude · validation ingénieur requise</span><span>Modèle XYZ · {level.level_id}</span></div>
  </main>
  <aside id="studio-inspector" className="inspector-panel" aria-label="Propriétés et conception IA" hidden={!inspectorOpen}><div className="inspector-tabs"><button onClick={()=>setRightTab('properties')} className={rightTab==='properties'?'active':''}><SlidersHorizontal size={16}/>Propriétés</button><button onClick={()=>setRightTab('ai')} className={rightTab==='ai'?'active':''}><Sparkles size={16}/>Conception IA</button><div className="inspector-actions">
    <button type="button" className="panel-width-toggle" onClick={()=>setWidePanel(v=>!v)} aria-label={widePanel?'Réduire le panneau':'Agrandir le panneau'} title={widePanel?'Réduire le panneau':'Agrandir le panneau'}>{widePanel?<Minimize2 size={15}/>:<Maximize2 size={15}/>}</button>
    {inspectorOpen&&inspectorToggle}
   </div></div><div className="inspector-scroll" tabIndex={0} aria-label="Contenu du panneau" role="region">{rightTab==='properties'?<Inspector scene={scene} index={index} selection={selection} edit={edit} select={choose} remove={remove}/>:<AIPanel key={JSON.stringify([scene.project_id,level.level_id,level.source?.id??level.reference_name])} scene={scene} levelId={level.level_id} revision={revision} lots={selectedLots} onContextChange={patch=>edit(next=>Object.assign(next.levels[index],patch))} onPreview={previewPlan} onApply={(next,expected)=>{if(expected!==revision||taskLock.current)return false;commit(parseScene(next));setSelection(null);setFitToken(t=>t+1);notify('Proposition appliquée au plan.');return true;}}/>}</div><div className="inspector-footer"><img src="/brand/novelexia-symbol-color.svg" alt="" width="28" height="22"/><span>Précision. Intégration. Intelligence.</span></div></aside>
  </div>
  {message&&<div className="toast" role="status"><Info size={17}/><span>{message}</span><button aria-label="Fermer la notification" onClick={()=>setMessage('')}><X size={16}/></button></div>}
  {busy&&<div className="busy-indicator" role="status"><LoaderCircle size={15} className="spin"/>{busy}…</div>}
  {modal&&<ModalView busy={!!busy} title={({new:'Créer un projet',projects:'Vos projets',import:'Importer un plan',export:'Exporter votre étude',quote:'Devis estimatif',rules:'Règles de pré-étude',calibrate:'Calibrer le plan',level:'Ajouter un niveau',review:'Revue de la géométrie',about:'CFA Studio · Version 0.3'})[modal]} close={()=>{if(!busy)setModal(null);}}>
   {modalError&&<div className="form-error" role="alert">{modalError}</div>}
   {modal==='new'&&<>{draftSuspended.current&&<div className="notice"><span>Un brouillon illisible est conservé. Téléchargez-le avant de créer un nouveau projet.</span><button className="button subtle" onClick={()=>download(localStorage.getItem(DRAFT_KEY)||'{}','novelexia-brouillon-recuperation.json')}>Récupérer</button></div>}<p className="dialog-intro">Un espace pour concevoir votre prochaine implantation CFA.</p><label className="field"><span>Nom du projet</span><input value={newName} onChange={e=>setNewName(e.target.value)} maxLength={100}/></label><div className="dialog-actions"><button className="button subtle" onClick={()=>{const demo=routeScene(demoScene(),0);resetHistory();draftSuspended.current=false;commit(demo,false);setIndex(0);setCloudVersion(0);setSelection(null);setFitToken(t=>t+1);setModal(null);}}>Recharger le démonstrateur</button><button className="button primary" disabled={!newName.trim()} onClick={()=>{resetHistory();draftSuspended.current=false;commit({schema_version:'0.1',project_id:uid('proj'),name:newName.trim(),scale_px_per_meter:50,coordinate_system:'metres_x_right_y_down_z_up',rules:clone(DEFAULT_RULES),levels:[blankLevel()]});setIndex(0);setCloudVersion(0);setSelection(null);setFitToken(t=>t+1);setModal(null);}}>Créer le projet</button></div><p className="micro-note">Enregistrez votre projet actuel avant d’en ouvrir un autre.</p></>}
   {modal==='projects'&&<><p className="dialog-intro">Les projets enregistrés sont privés et associés à votre compte.</p><div className="saved-projects">{projects.map(p=><button key={p.project_id} onClick={()=>task('Ouverture',async()=>{const data=await sessionFetch('/api/projects?id='+encodeURIComponent(p.project_id),{cache:'no-store'}).then(jsonResponse);resetHistory();commit(parseScene(data.scene),false);setSavedRevision(revision+1);setIndex(0);setCloudVersion(data.revision);setSelection(null);setFitToken(t=>t+1);setModal(null);notify('Projet ouvert.');})}><FolderOpen size={20}/><span><b>{p.name}</b><small>Version {p.revision} · {new Date(p.updated_at).toLocaleDateString('fr-FR')}</small></span><ChevronRight size={17}/></button>)}</div>{!busy&&!projects.length&&!modalError&&<div className="empty-state">Aucun projet enregistré. Le bouton Enregistrer sauvegarde votre étude.</div>}<button className="button subtle" onClick={()=>openModal('import')}><FileJson size={17}/>Ouvrir un fichier projet JSON</button></>}
   {modal==='import'&&<>
    <label className="drop-zone"><Upload size={30}/><b>{importFile?.name||'Choisir ou déposer un fichier'}</b><span>PDF, DXF, DWG ou projet JSON · 25 Mo maximum</span>
     <input type="file" aria-label="Plan de référence ou projet" accept=".json,.dxf,.pdf,.dwg" onChange={e=>{setImportFile(e.target.files?.[0]||null);setPdfPage(1);setModalError('');}}/>
    </label>
    {!importFile?.name.toLowerCase().endsWith('.json')&&<>
     <div className="field-grid">
      <label className="field"><span>Niveau de destination</span><select value={importTarget??''} onChange={e=>setImportTarget(e.target.value||null)}>
       {scene.levels.map(l=><option key={l.level_id}>{l.level_id}</option>)}{scene.levels.length<20&&<option value="">Ajouter un niveau…</option>}
      </select></label>
      {importFile?.name.toLowerCase().endsWith('.pdf')&&<label className="field"><span>Page PDF</span><input type="number" min="1" max="1000" step="1" value={pdfPage||''} onChange={e=>setPdfPage(Number(e.target.value))}/></label>}
     </div>
     {importTarget===null&&<LevelInputs value={newLevel} onChange={setNewLevel}/>}
    </>}
    <div className="notice"><Info size={17}/><span>{preview?'Les PDF sont affichés comme fonds de plan dans ce navigateur. Le DWG nécessite le serveur CAO.':'Pour un PDF à plusieurs étages, importez chaque page sur le niveau correspondant.'}</span></div>
    <div className="dialog-actions"><button className="button primary" disabled={!importFile||!!busy} onClick={importPlan}>{busy?<LoaderCircle className="spin" size={17}/>:<Upload size={17}/>}Importer</button></div>
   </>}
   {modal==='quote'&&<EstimatePanel scene={scene} onSave={value=>edit(s=>{s.estimate=value;})} onPdf={()=>exportDocument('quote')}/>}
   {modal==='export'&&<>
    {scene.levels.some(l=>l.base_image)&&<CheckToggle label="Superposer au plan source" checked={overlay} onChange={()=>setOverlay(v=>!v)}/>}
    <div className="export-options">
     <button onClick={()=>exportDocument('pdf')}><FileText/><span><b>Plans d’implantation PDF</b><small>Synthèse et lots de chaque niveau, puis nomenclature</small></span><Download size={17}/></button>
     <button onClick={()=>exportDocument('schedule')}><Table2/><span><b>Nomenclature PDF</b><small>Quantités et références par niveau</small></span><Download size={17}/></button>
     <button onClick={()=>exportDocument('quote')}><Calculator/><span><b>Devis estimatif PDF</b><small>Matériel, pose et étude · Burkina Faso · FCFA</small></span><Download size={17}/></button>
     {backend&&<button onClick={()=>exportDocument('xlsx')}><FileSpreadsheet/><span><b>Nomenclature Excel</b><small>Classeur XLSX avec carnet de câbles</small></span><Download size={17}/></button>}
     <button onClick={()=>download(scheduleCsv(scene),'novelexia-cfa-nomenclature.csv','text/csv;charset=utf-8')}><FileSpreadsheet/><span><b>Nomenclature & liaisons CSV</b><small>Repères, locaux et destinations des câbles</small></span><Download size={17}/></button>
     <button onClick={()=>{if(!level.calibrated||!level.reviewed){setModalError('Calibrez et validez le niveau avant export DXF.');return;}download(reviewDxf(level),'novelexia-cfa-revue.dxf','application/dxf');}}><FileBox/><span><b>Plan vectoriel de revue</b><small>DXF · architecture et implantation du niveau actif</small></span><Download size={17}/></button>
     <button onClick={()=>download(JSON.stringify(scene,null,2),'novelexia-cfa-project.json')}><FileJson/><span><b>Projet complet</b><small>JSON · géométrie, paramètres et chiffrage</small></span><Download size={17}/></button>
    </div>
    <div className="export-engine"><div><b>Dossier d’ingénierie complet</b><p>ZIP · plans PDF, devis, DXF natifs, nomenclature Excel et originaux disponibles.</p></div><button className="button primary" disabled={!backend||!!busy} onClick={()=>task('Export CAO',async()=>{download(await engine('export',{scene,level_id:level.level_id,overlay},true),'CFA-engineering-package.zip');notify('Dossier d’ingénierie exporté.');})}><Download size={16}/>Exporter le ZIP</button></div>
    {!backend&&<p className="micro-note">Le dossier ZIP est disponible avec le moteur CAO connecté.</p>}
   </>}
   {modal==='rules'&&<><p className="dialog-intro">Ces hypothèses préliminaires doivent être validées pour chaque bâtiment et équipement.</p><div className="field-grid">{(Object.entries({rj45_area:'Surface par double RJ45 (m²)',ap_radius:'Rayon Wi-Fi indicatif (m)',smoke_area:'Surface indicative détecteur (m²)',smoke_radius:'Rayon indicatif détecteur (m)',service_loop:'Réserve de câble (m)',speaker_dispersion:'Dispersion haut-parleur (°)'}) as [keyof Rules,string][]).map(([key,label])=><label className="field" key={key}><span>{label}</span><input type="number" min="0.1" max={key==='speaker_dispersion'?169:1000} step="0.1" value={rules[key]} onChange={e=>setRules(r=>({...r,[key]:Number(e.target.value)}))}/></label>)}</div><div className="notice"><Info size={17}/><span>Aucune conformité SSI, couverture radio ou performance acoustique n’est certifiée par ces valeurs.</span></div><div className="dialog-actions"><button className="button primary" onClick={()=>{if(Object.entries(rules).some(([k,v])=>!Number.isFinite(v)||(k==='service_loop'?v<0:v<=0)||v>1000)||rules.speaker_dispersion>=170){setModalError('Vérifiez les valeurs des paramètres.');return;}edit(s=>{s.rules=clone(rules);s.levels.forEach((_,i)=>updateWiring(s,i));});setModal(null);notify('Paramètres mis à jour. Régénérez pour les appliquer.');}}>Appliquer les paramètres</button></div></>}
   {modal==='calibrate'&&calibration&&<><p className="dialog-intro">Entrez la distance réelle entre les deux points sélectionnés.</p><label className="field"><span>Distance réelle (m)</span><input type="number" autoFocus min="0.001" step="0.01" value={calibration.distance} onChange={e=>setCalibration(c=>c?{...c,distance:e.target.value}:null)} placeholder="Ex. 0,90"/></label><div className="dialog-actions"><button className="button primary" onClick={calibrate}><Ruler size={16}/>Calibrer le niveau</button></div></>}
   {modal==='level'&&<>
    <LevelInputs value={newLevel} onChange={setNewLevel}/>
    <div className="dialog-actions"><button className="button primary" onClick={()=>{
     try{const added=createLevel(newLevel,scene.levels);edit(s=>s.levels.push(added));setIndex(scene.levels.length);setSelection(null);setModal(null);}
     catch(error){setModalError(error instanceof Error?error.message:'Niveau invalide.');}
    }}>Ajouter le niveau</button></div>
   </>}
   {modal==='review'&&<><p className="dialog-intro">Vérifiez les éléments qui serviront de base aux calculs.</p>{!level.calibrated&&level.scale_hint&&<button className="button subtle" onClick={useScaleHint}>Vérifier la cote proposée · {level.scale_hint.label}</button>}<div className="review-list"><div>{level.calibrated?<CheckCircle2/>:<Info/>}<span><b>Échelle du niveau</b><small>{level.calibrated?'Coordonnées métriques actives.':'Utilisez l’outil Calibrer avec une distance connue.'}</small></span></div><div>{level.architecture.rooms.length&&!level.architecture.rooms.some(r=>r.type==='UNASSIGNED')?<CheckCircle2/>:<Info/>}<span><b>Qualification des locaux</b><small>{level.architecture.rooms.filter(r=>r.type!=='UNASSIGNED').length} / {level.architecture.rooms.length} locaux qualifiés.</small></span></div><div><Eye/><span><b>Murs et ouvertures</b><small>Contrôlez les murs, les portes, les fenêtres et le mobilier sur le plan.</small></span></div></div><div className="notice"><ShieldCheck size={18}/><span>La revue de géométrie autorise la génération. Elle ne certifie pas la conformité de l’installation.</span></div><div className="dialog-actions"><button className="button primary" disabled={!level.calibrated||!level.architecture.rooms.length||level.architecture.rooms.some(r=>r.type==='UNASSIGNED')} onClick={()=>{edit(s=>{s.levels[index].reviewed=true;});setModal(null);notify('Géométrie revue. Vous pouvez générer l’implantation.');}}><CheckCheck size={17}/>Je confirme la revue</button></div></>}
   {modal==='about'&&<><div className="about-brand"><img src="/brand/novelexia-primary-horizontal.svg" width="1390" height="220" alt="Novelexia"/></div><p className="dialog-intro">Un atelier de pré-étude pour les installations courant faible.</p><p>Cette version offre un éditeur 2D, les dix lots techniques, des implantations déterministes et une estimation de câblage. Le modèle stocke ses coordonnées en mètres et conserve l’élévation Z.</p><div className="notice"><Info size={18}/><span>Les calculs de revue sont indicatifs. Les plans d’exécution nécessitent une validation technique, normative et matérielle.</span></div><h3>Deux moteurs, un projet</h3><p>L’éditeur et le moteur CAO Python partagent un modèle de projet XYZ. Le serveur gère les comptes, la conservation des études, les imports PDF/DWG, les blocs DXF, Excel et les rapports PDF.</p><h3>Une IA facultative</h3><p>OpenAI et OpenRouter permettent la revue technique et la proposition d’implantations. Sur un PDF importé, le mode Plan d’étage peut aussi proposer des locaux nommés, des cotes, des murs, des ouvertures et du mobilier à partir de la page choisie. L’IA est désactivée par défaut. Une proposition doit être examinée puis appliquée explicitement ; aucun appel n’est effectué sans activation et consentement.</p><a className="button subtle" href="https://github.com/novelexia/novelexia-cfa-studio" target="_blank" rel="noopener noreferrer"><GitBranch size={16}/>Dépôt du projet</a></>}
  </ModalView>}
 </div>;
}
function BoxIcon(){return <Layers3 size={15}/>;}
