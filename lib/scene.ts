import demoFurniture from '../backend/examples/demo-furniture.json';
import type {Estimate} from './estimate';
export type Point3 = [number, number, number];
export const LOTS = {
  VDI: { name: 'VDI & réseaux', color: '#397dd4', short: 'VDI' },
  SSI: { name: 'Sécurité incendie', color: '#d95762', short: 'SSI' },
  CCTV: { name: 'Vidéosurveillance', color: '#228c83', short: 'CCTV' },
  CTRL_ACCES: { name: 'Contrôle d’accès', color: '#8b68c2', short: 'ACCÈS' },
  INTRUSION: { name: 'Intrusion', color: '#bd803f', short: 'INTR.' },
  SONO: { name: 'Sonorisation', color: '#b46b9c', short: 'SONO' },
  GTB: { name: 'Domotique & GTB', color: '#6b945c', short: 'GTB' },
  AV: { name: 'Audiovisuel', color: '#6373b1', short: 'AV' },
  ECLAIRAGE: { name: 'Éclairage et commandes', color: '#a56408', short: 'ÉCL.' },
  INTERPHONIE: { name: 'Interphonie', color: '#74919e', short: 'INTER.' },
} as const;
export type Lot = keyof typeof LOTS;
export type Coverage = { type: 'NONE' | 'CIRCLE' | 'CONE' | 'ACOUSTIC'; range_m?: number; fov_deg?: number; dispersion_deg?: number };
export type CatalogItem = { lot: Lot; label: string; glyph: string; mounting_height: number | null; coverage: Coverage; cable_type: string };
const c = (lot: Lot, label: string, glyph: string, mounting_height: number | null, coverage: Coverage = { type: 'NONE' }, cable_type = 'Cat6A S/FTP'): CatalogItem => ({ lot, label, glyph, mounting_height, coverage, cable_type });
export const CATALOG: Record<string, CatalogItem> = {
 GATEWAY:c('GTB','Passerelle domotique / IoT','GW',1.5,undefined,''),
 LIGHT:c('ECLAIRAGE','Point lumineux','PL',null,undefined,''), SWITCH:c('ECLAIRAGE','Interrupteur marche / arrêt','I/O',1.1,undefined,''), DIMMER:c('ECLAIRAGE','Variateur d’intensité','VAR',1.1,undefined,''),
 RJ45:c('VDI','Prise double RJ45','RJ',.3), AP:c('VDI','Point d’accès Wi-Fi','AP',null,{type:'CIRCLE',range_m:15}), RACK:c('VDI','Baie de brassage','B',0,undefined,''),
 SMOKE:c('SSI','Détecteur optique','D',null,{type:'CIRCLE',range_m:7.5},'SSI · à valider'), HEAT:c('SSI','Détecteur thermique','T',null,{type:'CIRCLE',range_m:5},'SSI · à valider'), DM:c('SSI','Déclencheur manuel','DM',1.3,undefined,'SSI · à valider'), SOUNDER:c('SSI','Diffuseur sonore / flash','DS',2.2,undefined,'SSI · à valider'),
 DOME:c('CCTV','Caméra dôme fixe','C',2.7,{type:'CONE',range_m:12,fov_deg:90}), BULLET:c('CCTV','Caméra bullet','C',2.7,{type:'CONE',range_m:20,fov_deg:60}), PTZ:c('CCTV','Caméra PTZ','P',2.7,{type:'CONE',range_m:25,fov_deg:90}),
 READER:c('CTRL_ACCES','Lecteur de badge','L',1.3), LOCK:c('CTRL_ACCES','Ventouse','V',2.1), EXIT:c('CTRL_ACCES','Bouton de sortie','BS',1.3), DOOR:c('CTRL_ACCES','Contact de porte','CP',2.1), CONTROLLER:c('CTRL_ACCES','Contrôleur d’accès','CA',1.5),
 PIR:c('INTRUSION','Détecteur PIR','PIR',2.2,{type:'CONE',range_m:10,fov_deg:90}), CONTACT:c('INTRUSION','Contact magnétique','CM',2.1), KEYPAD:c('INTRUSION','Clavier','CL',1.4), SIREN:c('INTRUSION','Sirène','S',2.2),
 SPEAKER:c('SONO','Haut-parleur plafond','HP',null,{type:'ACOUSTIC',dispersion_deg:90},'2 × 1,5 mm² · à valider'), WALLSPK:c('SONO','Haut-parleur mural','HP',2.2,{type:'CONE',range_m:6,fov_deg:90}),
 KNX:c('GTB','Capteur KNX / DALI','K',null,{type:'CIRCLE',range_m:4},'Bus KNX · à valider'), THERMO:c('GTB','Thermostat','TH',1.5), ACTUATOR:c('GTB','Actionneur','A',1.5),
 SCREEN:c('AV','Écran de réunion','E',1.5,{type:'CONE',range_m:5,fov_deg:60}), HUB:c('AV','Hub de table','H',.75), MIC:c('AV','Microphone','M',.75),
 INTERCOM:c('INTERPHONIE','Platine vidéo','I',1.4,{type:'CONE',range_m:5,fov_deg:90}), MONITOR:c('INTERPHONIE','Moniteur intérieur','MI',1.5)
};
export type Wall = { id:string;p1:Point3;p2:Point3;thickness:number;height:number };
export type Room = { lighting_control?:'switch'|'dimmer'|null;id:string;name:string;type:string;polygon:Point3[];ceiling_height:number };
export type Door = { swing_side?:'left'|'right'|'unknown';id:string;position:Point3;width:number;rotation_deg:number;is_exit:boolean;controlled:boolean;exterior:boolean };
export type PlanWindow = {id:string;position:Point3;width:number;rotation_deg:number};
export const FURNITURE_TYPES = {desk:'Bureau',table:'Table',chair:'Chaise',storage:'Rangement',bed:'Lit',sofa:'Canapé',sanitary:'Sanitaire',other:'Mobilier'} as const;
export type Furniture = PlanWindow & {kind:keyof typeof FURNITURE_TYPES;label:string;depth:number};
export type ScaleHint = {start:Point3;end:Point3;metres:number;label:string};
export type Tray = {generated?:boolean;id:string;points:Point3[];width_mm:number};
export type CablePath = {target_id:string;via:Point3[]};
export type Device = { id:string;lot:Lot;symbol_code:string;position:{x:number;y:number;z:number};rotation_deg:number;mounting_height:number;ceiling_height:number;room_id:string|null;generated:boolean;coverage:Coverage;cable:{override?:CablePath|null;type:string;target_rack:string|null;target_control?:string|null;calc_length_m:number|null;route:Point3[];status:string} };
export type FloorContext = {ai_profile?:string;ai_note?:string};
export type Level = FloorContext & {wired_lighting?:boolean;wiring_active?:boolean;calibration_reference?:ScaleHint|null;reference_name?:string|null;scale_hint?:ScaleHint|null;lighting_control?:'switch'|'dimmer';level_id:string;elevation_z:number;default_ceiling_height:number;architecture:{walls:Wall[];doors:Door[];rooms:Room[];windows?:PlanWindow[];furniture?:Furniture[]};devices:Device[];cable_trays:Tray[];calibrated:boolean;reviewed:boolean;source:{id:string;ext:'.pdf'|'.dxf'|'.dwg';name:string;page:number;insunits?:number|null}|null;base_image:{data:string;x:number;y:number;width:number;height:number}|null};
export type Rules={rj45_area:number;ap_radius:number;smoke_area:number;smoke_radius:number;service_loop:number;speaker_dispersion:number};
export type Scene={estimate?:Estimate|null;schema_version:'0.1';project_id:string;name:string;scale_px_per_meter:number;coordinate_system:string;rules:Rules;levels:Level[]};
export const DEFAULT_RULES:Rules={rj45_area:10,ap_radius:15,smoke_area:60,smoke_radius:7.5,service_loop:2,speaker_dispersion:90};
export const ROOM_TYPES:Record<string,string>={OFFICE:'Bureau',MEETING:'Salle de réunion',CORRIDOR:'Circulation',TECH:'Local technique',WC:'WC / sanitaires',GUARD:'Guérite',WORKSHOP:'Atelier',LIVING:'Séjour',BEDROOM:'Chambre',KITCHEN:'Cuisine',BALCONY:'Balcon',TERRACE:'Terrasse',BATHROOM:'Salle de bains',LAUNDRY:'Buanderie',STORAGE:'Cellier / réserve',GARAGE:'Garage',STAIRS:'Escalier',HALL:'Hall / accueil',OTHER:'Autre',UNASSIGNED:'À qualifier'};
export const clone=<T,>(x:T):T=>JSON.parse(JSON.stringify(x));
export const point=(x:number,y:number,z=0):Point3=>[x,y,z];
export const uid=(prefix:string)=>`${prefix}-${globalThis.crypto?.randomUUID?.().slice(0,8) || Math.random().toString(16).slice(2,10)}`;
export function blankLevel(name='RDC',z=0):Level{return {level_id:name,elevation_z:z,default_ceiling_height:2.8,architecture:{walls:[],doors:[],rooms:[],windows:[],furniture:[]},devices:[],cable_trays:[],calibrated:true,reviewed:false,source:null,base_image:null};}
export const area=(p:Point3[])=>Math.abs(p.reduce((s,v,i)=>{const q=p[(i+1)%p.length];return s+v[0]*q[1]-v[1]*q[0];},0))/2;
export function inside(x:number,y:number,p:Point3[]){let hit=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;}return hit;}
export function center(room:Pick<Room,'polygon'>):Point3{const p=room.polygon, x=p.reduce((s,v)=>s+v[0],0)/p.length,y=p.reduce((s,v)=>s+v[1],0)/p.length;if(inside(x,y,p))return point(x,y,p[0][2]);const xs=p.map(v=>v[0]),ys=p.map(v=>v[1]);for(let i=1;i<20;i++)for(let j=1;j<20;j++){const a=Math.min(...xs)+(Math.max(...xs)-Math.min(...xs))*i/20,b=Math.min(...ys)+(Math.max(...ys)-Math.min(...ys))*j/20;if(inside(a,b,p))return point(a,b,p[0][2]);}return p[0];}
export function deviceAt(level:Level,code:string,x:number,y:number,rotation=0,generated=false,roomId:string|null=null):Device{const item=CATALOG[code];if(!item)throw Error('Symbole inconnu');const ceil=level.architecture.rooms.find(r=>r.id===roomId)?.ceiling_height??level.default_ceiling_height,h=Math.max(0,Math.min(ceil,item.mounting_height??ceil-.05));let i=1;while(level.devices.some(d=>d.id===`${code}-${String(i).padStart(2,'0')}`))i++;return {id:`${code}-${String(i).padStart(2,'0')}`,lot:item.lot,symbol_code:code,position:{x,y,z:level.elevation_z+h},rotation_deg:((rotation%360)+360)%360,mounting_height:h,ceiling_height:ceil,room_id:roomId,generated,coverage:clone(item.coverage),cable:{type:item.cable_type,target_rack:null,calc_length_m:null,route:[],status:'unrouted'}};}
export function invalidate(level:Level){
  for(const d of level.devices){
    delete d.cable.target_control;
    Object.assign(d.cable,{route:[],calc_length_m:null,target_rack:null,status:'unrouted'});
  }
}
export function generate(scene:Scene,index:number,selected:Lot[]):Scene{const s=clone(scene),l=s.levels[index],r=s.rules;if(!l.calibrated||!l.reviewed)throw Error('Calibrez et validez la géométrie avant de générer.');if(!l.architecture.rooms.length||l.architecture.rooms.some(r=>r.type==='UNASSIGNED'))throw Error('Qualifiez les locaux avant de générer.');l.devices=l.devices.filter(d=>!(d.generated&&selected.includes(d.lot)));const put=(code:string,x:number,y:number,angle=0,room:Room|null=null)=>{if(l.devices.length>=2000)throw Error('Limite de la revue : 2 000 équipements.');const d=deviceAt(l,code,x,y,angle,true,room?.id??null);l.devices.push(d);return d;};
 function grid(room:Room,spacing:number){const p=room.polygon,x0=Math.min(...p.map(v=>v[0])),x1=Math.max(...p.map(v=>v[0])),y0=Math.min(...p.map(v=>v[1])),y1=Math.max(...p.map(v=>v[1])),nx=Math.max(1,Math.ceil((x1-x0)/spacing)),ny=Math.max(1,Math.ceil((y1-y0)/spacing));if(nx*ny>2000)throw Error('Vérifiez l’échelle du plan.');const result:Point3[]=[];for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){const x=x0+(i+.5)*(x1-x0)/nx,y=y0+(j+.5)*(y1-y0)/ny;if(inside(x,y,p))result.push(point(x,y));}return result.length?result:[center(room)];}
 for(const room of l.architecture.rooms){const [x,y]=center(room),p=room.polygon,x0=Math.min(...p.map(v=>v[0])),y0=Math.min(...p.map(v=>v[1])),typ=room.type,occupied=['OFFICE','MEETING','HALL','CORRIDOR'].includes(typ);
 if(selected.includes('VDI')){if(typ==='TECH')put('RACK',x,y,0,room);if(['OFFICE','MEETING'].includes(typ)){const lengths=p.map((a,i)=>Math.hypot(a[0]-p[(i+1)%p.length][0],a[1]-p[(i+1)%p.length][1])),perim=lengths.reduce((a,b)=>a+b,0),n=Math.min(250,Math.ceil(area(p)/r.rj45_area));for(let i=0;i<n;i++){let t=(i+.5)*perim/n,j=0;while(t>lengths[j]&&j<lengths.length-1){t-=lengths[j];j++;}const a=p[j],b=p[(j+1)%p.length],f=lengths[j]?t/lengths[j]:0;let xx=a[0]+(b[0]-a[0])*f,yy=a[1]+(b[1]-a[1])*f,dist=Math.hypot(x-xx,y-yy)||1;xx+=(x-xx)/dist*.22;yy+=(y-yy)/dist*.22;put('RJ45',xx,yy,0,room);}}if(occupied)for(const [a,b] of grid(room,r.ap_radius*Math.sqrt(2)))put('AP',a+.30,b,0,room).coverage.range_m=r.ap_radius;}
 if(selected.includes('SSI')&&!['BALCONY','TERRACE'].includes(typ)){for(const [a,b] of grid(room,Math.min(Math.sqrt(r.smoke_area),r.smoke_radius*Math.sqrt(2))))put('SMOKE',a-.30,b,0,room).coverage.range_m=r.smoke_radius;if(['CORRIDOR','HALL'].includes(typ))put('SOUNDER',x,y+.55,0,room);}
 let cx=x0+.4,cy=y0+.4;if(!inside(cx,cy,p)){cx=x;cy=y;}const angle=Math.atan2(y-cy,x-cx)*180/Math.PI;
 if(selected.includes('CCTV')&&['HALL','CORRIDOR','TECH'].includes(typ))put('DOME',cx,cy,angle,room);
 if(selected.includes('INTRUSION')&&!['CORRIDOR','BALCONY','TERRACE'].includes(typ))put('PIR',cx,cy+.25,angle,room);
 if(selected.includes('SONO')&&occupied){const radius=Math.max(.5,(room.ceiling_height-1.2)*Math.tan(r.speaker_dispersion*Math.PI/360));for(const [a,b] of grid(room,radius*Math.sqrt(2)))put('SPEAKER',a,b,0,room).coverage.dispersion_deg=r.speaker_dispersion;}
 if(selected.includes('ECLAIRAGE')){put('LIGHT',x,y,0,room);const a=p[0],b=p[1];put((room.lighting_control??l.lighting_control)==='dimmer'?'DIMMER':'SWITCH',(a[0]+b[0])/2,(a[1]+b[1])/2,0,room);}
 if(selected.includes('GTB')&&!l.devices.some(d=>d.symbol_code==='GATEWAY')&&room===(l.architecture.rooms.find(r=>r.type==='TECH')??l.architecture.rooms[0]))put('GATEWAY',x+(p[0][0]-x)*.45,y+(p[0][1]-y)*.45,0,room);
 if(selected.includes('GTB')&&occupied){put('KNX',x,y-.5,0,room);put('THERMO',x0+.4,y,0,room);}if(selected.includes('AV')&&typ==='MEETING'){put('SCREEN',x,y0+.3,90,room);put('HUB',x,y,0,room);put('MIC',x+.6,y,0,room);}if(selected.includes('CTRL_ACCES')&&typ==='TECH')put('CONTROLLER',x+.5,y,0,room);
 }
 for(const door of l.architecture.doors){const [x,y]=door.position,a=door.rotation_deg*Math.PI/180,u=Math.cos(a),v=Math.sin(a),nx=-v,ny=u;if(selected.includes('SSI')&&door.is_exit)put('DM',x+u*.7,y+v*.7);if(selected.includes('CTRL_ACCES')&&door.controlled){put('READER',x+u*.7-nx*.24,y+v*.7-ny*.24);put('EXIT',x+u*.7+nx*.24,y+v*.7+ny*.24);put('DOOR',x,y);put('LOCK',x+u*.3,y+v*.3);}if(selected.includes('INTRUSION')&&door.exterior)put('CONTACT',x,y);if(selected.includes('INTERPHONIE')&&door.exterior){put('INTERCOM',x+nx*.35,y+ny*.35,door.rotation_deg+90);put('MONITOR',x-nx*.7,y-ny*.7);}}
 invalidate(l);return s;}
export function coveragePolygon(d:Device,l:Level):Point3[]{if(d.coverage.type!=='CONE')return [];const {x,y}=d.position,r=d.coverage.range_m||0,a=d.rotation_deg*Math.PI/180,f=(d.coverage.fov_deg||90)*Math.PI/180;return [point(x,y),...Array.from({length:91},(_,i)=>{const angle=a-f/2+f*i/90,vx=Math.cos(angle),vy=Math.sin(angle);let best=r;for(const w of l.architecture.walls){const ax=w.p1[0]-x,ay=w.p1[1]-y,ux=w.p2[0]-w.p1[0],uy=w.p2[1]-w.p1[1],det=vx*uy-vy*ux;if(Math.abs(det)<1e-10)continue;const t=(ax*uy-ay*ux)/det,u=(ax*vy-ay*vx)/det;if(t>=0&&u>=0&&u<=1)best=Math.min(t,best);}return point(x+vx*best,y+vy*best);})];}
export function demoScene():Scene{const l=blankLevel();l.reviewed=true;l.architecture.furniture=clone(demoFurniture) as Furniture[];const rooms:Array<[string,string,string,number,number,number,number]>=[['r1','Open space','OFFICE',0,0,10,6],['r2','Salle de réunion','MEETING',10,0,8,6],['r3','Local technique','TECH',18,0,6,6],['r4','Circulation','CORRIDOR',0,6,24,2.5],['r5','Bureau 01','OFFICE',0,8.5,8,5.5],['r6','Bureau 02','OFFICE',8,8.5,8,5.5],['r7','Accueil','HALL',16,8.5,8,5.5]];l.architecture.rooms=rooms.map(([id,name,type,x,y,w,h])=>({id,name,type,polygon:[point(x,y),point(x+w,y),point(x+w,y+h),point(x,y+h)],ceiling_height:2.8}));const segs:number[][][]=[[[0,0],[24,0]],[[0,0],[0,6.7]],[[0,7.9],[0,14]],[[0,14],[24,14]],[[24,0],[24,10.3]],[[24,11.5],[24,14]],[[10,0],[10,6]],[[18,0],[18,6]],[[8,8.5],[8,14]],[[16,8.5],[16,14]]];let n=0;for(const [y,openings] of [[6,[4,13,21]],[8.5,[3,11,19]]] as [number,number[]][]){let a=0;for(const x of openings){segs.push([[a,y],[x-.5,y]]);a=x+.5;l.architecture.doors.push({id:`d${++n}`,position:point(x,y),width:1,rotation_deg:0,is_exit:false,controlled:x===21,exterior:false});}segs.push([[a,y],[24,y]]);}l.architecture.doors.push({id:'d-main',position:point(0,7.3),width:1.2,rotation_deg:90,is_exit:true,controlled:true,exterior:true},{id:'d-exit',position:point(24,10.9),width:1.2,rotation_deg:90,is_exit:true,controlled:false,exterior:true});l.architecture.walls=segs.map(([a,b],i)=>({id:`w${i}`,p1:point(a[0],a[1]),p2:point(b[0],b[1]),thickness:.18,height:2.8}));l.cable_trays=[{id:'ct1',points:[point(.6,7.25,2.75),point(23.4,7.25,2.75)],width_mm:300},{id:'ct2',points:[point(21,7.25,2.75),point(21,3,2.75)],width_mm:300}];return generate({schema_version:'0.1',project_id:'demo-tertiaire',name:'Bâtiment tertiaire — Pré-étude',scale_px_per_meter:50,coordinate_system:'metres_x_right_y_down_z_up',rules:clone(DEFAULT_RULES),levels:[l]},0,['VDI','SSI','CCTV','CTRL_ACCES']);}
