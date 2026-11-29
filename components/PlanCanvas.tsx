'use client';
import {useEffect,useRef,useState,useCallback,type PointerEvent as ReactPointerEvent} from 'react';
import {Crosshair,Plus,Minus,Maximize2,Navigation} from 'lucide-react';
import {LOTS,CATALOG,area,center,coveragePolygon,type Device,type Level,type Lot,type Point3} from '@/lib/scene';
import {metricFactor,roomDimensions} from '@/lib/architecture';
export type Selection={kind:'device'|'room'|'wall'|'door'|'window'|'furniture'|'tray';id:string}|null;
export type Tool='select'|'pan'|'wall'|'room'|'door'|'window'|'furniture'|'tray'|'calibrate'|'measure'|'place';
type Props={overlay:boolean;level:Level;selection:Selection;onSelect:(s:Selection)=>void;onMove:(id:string,x:number,y:number)=>void;onDraw:(tool:Tool,a:Point3,b?:Point3)=>void;tool:Tool;snap:boolean;hidden:Lot[];coverage:boolean;cables:boolean;labels:boolean;activeLot:Lot;fitToken:number;demo:boolean;readOnly:boolean};
const list=(p:Point3[])=>p.map(v=>`${v[0]},${v[1]}`).join(' ');
export default function PlanCanvas({level,overlay,selection,onSelect,onMove,onDraw,tool,snap,hidden,coverage,cables,labels,activeLot,fitToken,demo,readOnly}:Props){
 const background=level.base_image;
 const factor=metricFactor(level);
 const svgRef=useRef<SVGSVGElement>(null),containerRef=useRef<HTMLDivElement>(null);const [size,setSize]=useState({w:860,h:630}),[view,setView]=useState({x:-2.5,y:-3,w:29,h:20}),[draft,setDraft]=useState<Point3|null>(null),[cursor,setCursor]=useState<Point3>([0,0,0]),[moving,setMoving]=useState<{id:string;x:number;y:number}|null>(null);
 const dragging=useRef<{type:'pan'|'device';start:Point3;view:typeof view;id?:string;origin?:Point3;moved:boolean}|null>(null);
 useEffect(()=>{const el=containerRef.current;if(!el)return;const obs=new ResizeObserver(([entry])=>setSize({w:entry.contentRect.width,h:entry.contentRect.height}));obs.observe(el);return()=>obs.disconnect();},[]);
 const fit=useCallback(()=>{const pts=level.architecture.walls.flatMap(w=>[w.p1,w.p2]).concat(level.architecture.rooms.flatMap(r=>r.polygon),level.devices.map(d=>[d.position.x,d.position.y,0] as Point3));pts.push(...(level.architecture.windows??[]).map(o=>o.position),...(level.architecture.furniture??[]).map(o=>o.position),...level.architecture.doors.map(o=>o.position));if(level.calibration_reference)pts.push(level.calibration_reference.start,level.calibration_reference.end);if(background)pts.push([background.x,background.y,0],[background.x+background.width,background.y+background.height,0]);if(!pts.length)pts.push([0,0,0],[24,14,0]);const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);let w=Math.max(5,x1-x0)*1.22,h=Math.max(4,y1-y0)*1.35;const ratio=Math.max(1,size.w)/Math.max(1,size.h);if(w/h<ratio)w=h*ratio;else h=w/ratio;setView({x:(x0+x1-w)/2,y:(y0+y1-h)/2,w,h});},[level.level_id,size.w,size.h,fitToken]);
 useEffect(()=>{fit();},[fit]);useEffect(()=>{setDraft(null);},[tool,level.level_id]);
 const px=view.w/Math.max(1,size.w),scale=8.5*px,font=12*px,coord=(clientX:number,clientY:number,doSnap=true):Point3=>{const local=new DOMPoint(clientX,clientY).matrixTransform(svgRef.current!.getScreenCTM()!.inverse());let {x,y}=local;if(doSnap&&snap&&level.calibrated&&tool!=='calibrate'&&tool!=='measure'){x=Math.round(x*4)/4;y=Math.round(y*4)/4;}return [x,y,level.elevation_z];};
 const zoom=(factor:number,p:Point3=[view.x+view.w/2,view.y+view.h/2,0])=>setView(v=>{if(v.w*factor<1||v.w*factor>10000)return v;return {x:p[0]+(v.x-p[0])*factor,y:p[1]+(v.y-p[1])*factor,w:v.w*factor,h:v.h*factor};});
 useEffect(()=>{
  const svg=svgRef.current;
  if(!svg)return;
  function wheel(event:WheelEvent){
   if(!(event.ctrlKey||event.metaKey)||event.deltaY===0)return;
   event.preventDefault();
   const rect=svg!.getBoundingClientRect();
   setView(current=>{
    const factor=event.deltaY>0?1.1:1/1.1;
    if(current.w*factor<1||current.w*factor>10000)return current;
    const x=current.x+(event.clientX-rect.left)/rect.width*current.w;
    const y=current.y+(event.clientY-rect.top)/rect.height*current.h;
    return {x:x+(current.x-x)*factor,y:y+(current.y-y)*factor,w:current.w*factor,h:current.h*factor};
   });
  }
  svg.addEventListener('wheel',wheel,{passive:false});
  return ()=>svg.removeEventListener('wheel',wheel);
 },[]);
 const touchStart=useRef<{x:number;y:number}|null>(null);
 function down(e:ReactPointerEvent<SVGSVGElement>){
  if(!e.isPrimary){touchStart.current=null;return;}
  if(e.pointerType==='touch' && tool!=='pan' && !(tool==='select' && (e.target as Element).closest('[data-kind="device"]'))){
   touchStart.current={x:e.clientX,y:e.clientY};
   return;
  }
  interact(e);
 }
 function interact(e:ReactPointerEvent<SVGSVGElement>,allowDrag=true){if(e.button===2)return;const p=coord(e.clientX,e.clientY),target=(e.target as Element).closest('[data-kind]');if(tool==='pan'||e.button===1){e.preventDefault();dragging.current={type:'pan',start:coord(e.clientX,e.clientY,false),view:{...view},moved:false};e.currentTarget.setPointerCapture(e.pointerId);return;}if(readOnly)return;if(tool==='select'){const kind=target?.getAttribute('data-kind');const selected=target?{kind:(kind==='cable'?'device':kind) as NonNullable<Selection>['kind'],id:target.getAttribute('data-id')!}:null;onSelect(selected);if(allowDrag&&kind==='device'&&selected){const d=level.devices.find(x=>x.id===selected.id)!;dragging.current={type:'device',start:coord(e.clientX,e.clientY,false),view:{...view},id:d.id,origin:[d.position.x,d.position.y,d.position.z],moved:false};e.currentTarget.setPointerCapture(e.pointerId);}return;}if(tool==='place'||tool==='door'){onDraw(tool,p);return;}if(!draft){setDraft(p);return;}if(Math.hypot(p[0]-draft[0],p[1]-draft[1])>.02)onDraw(tool,draft,p);setDraft(null);}
 function move(e:ReactPointerEvent<SVGSVGElement>){const p=coord(e.clientX,e.clientY,false);setCursor(p);const drag=dragging.current;if(!drag)return;if(drag.type==='pan'){const rect=e.currentTarget.getBoundingClientRect(),x=drag.view.x+(e.clientX-rect.left)/rect.width*drag.view.w,y=drag.view.y+(e.clientY-rect.top)/rect.height*drag.view.h;setView({...drag.view,x:drag.view.x-(x-drag.start[0]),y:drag.view.y-(y-drag.start[1])});return;}let x=drag.origin![0]+p[0]-drag.start[0],y=drag.origin![1]+p[1]-drag.start[1];if(snap&&level.calibrated){x=Math.round(x*4)/4;y=Math.round(y*4)/4;}drag.moved=true;setMoving({id:drag.id!,x,y});}
 function up(e:ReactPointerEvent<SVGSVGElement>){
  const start=touchStart.current;
  touchStart.current=null;
  if(start && Math.hypot(e.clientX-start.x,e.clientY-start.y)<8)interact(e,false);
  const d=dragging.current;if(d?.type==='device'&&d.moved&&moving)onMove(moving.id,moving.x,moving.y);dragging.current=null;setMoving(null);}
 const visible=level.devices.filter(d=>!hidden.includes(d.lot)).map(d=>moving?.id===d.id?{...d,position:{...d.position,x:moving.x,y:moving.y}}:d);
 const coverDevices=visible.filter(d=>selection?.kind==='device'?d.id===selection.id:d.lot===activeLot);
 const roomColor=(type:string)=>type==='CORRIDOR'?'#e8edf2':type==='TECH'?'#e9edf5':'#fcfdff';
 return <div className={`plan-canvas tool-${tool}${readOnly?" read-only":""}`} ref={containerRef}>
  <svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="img" aria-label="Plan CFA interactif. Sélectionnez un équipement ou utilisez la liste des équipements." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{touchStart.current=null;dragging.current=null;setMoving(null);}}>
   <defs><pattern id="cfa-small-grid" width=".5" height=".5" patternUnits="userSpaceOnUse"><path d="M.5 0H0V.5" fill="none" stroke="#dde4ec" strokeWidth={px*.45}/></pattern><pattern id="cfa-grid" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="url(#cfa-small-grid)"/><path d="M2 0H0V2" fill="none" stroke="#cbd5e1" strokeWidth={px*.65}/></pattern></defs>
   <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="url(#cfa-grid)"/>
   {background&&overlay&&<image href={background.data} x={background.x} y={background.y} width={background.width} height={background.height} opacity={.32} pointerEvents="none"/>}
   {level.architecture.rooms.map(r=><polygon key={r.id} points={list(r.polygon)} fill={selection?.id===r.id?'#fff0df':roomColor(r.type)} fillOpacity={background&&overlay?0.12:1} stroke={selection?.id===r.id?'#fe6c02':'#dde3ec'} strokeWidth={px} data-kind="room" data-id={r.id}/>)}
   {(level.architecture.furniture??[]).map(o=><g key={o.id} data-kind="furniture" data-id={o.id} transform={`translate(${o.position[0]} ${o.position[1]}) rotate(${o.rotation_deg})`} stroke={selection?.id===o.id?'#fe6c02':'#79909d'} fill="#e8eef2" strokeWidth={px}>
    <title>{o.label}</title><rect x={-o.width/2} y={-o.depth/2} width={o.width} height={o.depth} rx={Math.min(o.width,o.depth)*.08} fillOpacity=".68"/>
    {['bed','sofa','chair','desk','storage'].includes(o.kind)&&<path d={`M${-o.width*.45} ${-o.depth*.22}h${o.width*.9}`} />}
    {o.kind==='sanitary'&&<ellipse rx={o.width*.34} ry={o.depth*.35}/>}
   </g>)}
   {coverage&&coverDevices.map(d=>{const c=d.coverage,color=LOTS[d.lot].color;if(c.type==='CONE')return <polygon key={d.id} points={list(coveragePolygon(d,level))} fill={color} fillOpacity=".11" stroke={color} strokeOpacity=".65" strokeWidth={px*1.1} pointerEvents="none"/>;if(c.type==='CIRCLE'||c.type==='ACOUSTIC'){const r=c.type==='ACOUSTIC'?Math.max(0,(d.mounting_height-1.2)*Math.tan((c.dispersion_deg??90)*Math.PI/360)):c.range_m;return <circle key={d.id} cx={d.position.x} cy={d.position.y} r={r} fill={color} fillOpacity=".025" stroke={color} strokeOpacity=".35" strokeWidth={px} strokeDasharray={`${px*5} ${px*5}`} pointerEvents="none"/>;}return null;})}
   {level.cable_trays.map(t=><g key={t.id}><polyline data-kind="tray" data-id={t.id} points={list(t.points)} fill="none" stroke={selection?.id===t.id?'#c95a00':'#edac62'} strokeOpacity=".7" strokeWidth={Math.max(t.width_mm/1000,px*4)} strokeLinejoin="round"/><polyline points={list(t.points)} fill="none" stroke="#ad752f" strokeWidth={px*.8} strokeDasharray={`${px*4} ${px*4}`} pointerEvents="none"/></g>)}
   {cables&&visible.filter(d=>d.cable.route.length>1).map(d=><g key={d.id} data-kind="cable" data-id={d.id}><title>Liaison {d.id}</title><polyline points={list(d.cable.route)} fill="none" stroke="transparent" strokeWidth={px*7} pointerEvents="stroke"/><polyline points={list(d.cable.route)} fill="none" stroke={LOTS[d.lot].color} strokeOpacity={selection?.id===d.id?1:.65} strokeWidth={px*(selection?.id===d.id?2.5:1)} strokeDasharray={d.cable.override?undefined:`${px*4} ${px*3}`} pointerEvents="none"/></g>)}
   {level.architecture.walls.map(w=><line key={w.id} data-kind="wall" data-id={w.id} x1={w.p1[0]} y1={w.p1[1]} x2={w.p2[0]} y2={w.p2[1]} stroke={selection?.id===w.id?'#fe6c02':'#506074'} strokeWidth={Math.max(w.thickness,px*2)} strokeLinecap="square"/>)}
   {(level.architecture.windows??[]).map(o=><g key={o.id} data-kind="window" data-id={o.id} transform={`translate(${o.position[0]} ${o.position[1]}) rotate(${o.rotation_deg})`} stroke={selection?.id===o.id?'#fe6c02':'#456579'} strokeWidth={px}>
    <title>Fenêtre</title><rect x={-o.width/2} y={-.07} width={o.width} height={.14} fill="white"/><path d={`M${-o.width/2} 0h${o.width} M0 -.07v.14`}/></g>)}
   {level.architecture.doors.map(d=><g key={d.id} data-kind="door" data-id={d.id} transform={`translate(${d.position[0]} ${d.position[1]}) rotate(${d.rotation_deg})`} stroke={selection?.id===d.id?'#fe6c02':'#91a1b5'} fill="none" strokeWidth={px*1.1}><path transform={d.swing_side==='right'?'scale(1 -1)':undefined} d={d.swing_side==='unknown'?`M${-d.width/2} 0h${d.width}`:`M${-d.width/2} 0v${-d.width} A${d.width} ${d.width} 0 0 1 ${d.width/2} 0`} /><circle r={px*5} fill="#fff"/></g>)}
   {level.architecture.rooms.map(r=>{const [x,y]=center(r);return <g key={r.id} pointerEvents="none" textAnchor="middle" fill="#56677e"><text x={x} y={y-.38} fontSize={font} fontWeight="600">{r.name}</text><text x={x} y={y+.16} fontSize={font*.9} fill="#7b899b">{factor!==null&&`${level.calibrated?'':'≈ '}${roomDimensions(r,factor).map(n=>n.toFixed(1)).join(' × ')} m · ${(area(r.polygon)*factor*factor).toFixed(1)} m²`}</text></g>;})}
   {visible.map(d=>{const p=d.position,c=LOTS[d.lot].color,sel=selection?.kind==='device'&&selection.id===d.id;return <g key={d.id} transform={`translate(${p.x} ${p.y})`} data-kind="device" data-id={d.id} className="device-symbol"><title>{d.id} · {CATALOG[d.symbol_code].label}</title>{sel&&<circle r={scale*1.9} stroke="#fe6c02" strokeWidth={px*1.2} strokeDasharray={`${px*3} ${px*3}`} fill="#fe6c0215"/>}<rect x={-scale} y={-scale} width={scale*2} height={scale*2} rx={d.symbol_code==='RACK'?px*2:scale} fill="#fff" stroke={sel?'#fe6c02':c} strokeWidth={px*1.7}/><text textAnchor="middle" dominantBaseline="central" fill={c} fontSize={scale*.95} fontWeight="800">{CATALOG[d.symbol_code].glyph}</text>{d.coverage.type==='CONE'&&<path d={`M${scale*1.25} ${-scale*.35}L${scale*1.9} 0L${scale*1.25} ${scale*.35}Z`} fill={c} transform={`rotate(${d.rotation_deg})`}/>} {labels&&<text x={scale*1.3} y={-scale*1.4} fontSize={font*.8} fill={c} fontWeight="600" stroke="#fff" strokeWidth={px*2.8} paintOrder="stroke">{d.id}</text>}</g>;})}
   {level.calibration_reference&&<g pointerEvents="none" fill="#51647c">
    <line x1={level.calibration_reference.start[0]} y1={level.calibration_reference.start[1]} x2={level.calibration_reference.end[0]} y2={level.calibration_reference.end[1]} stroke="currentColor" strokeWidth={px} strokeDasharray={`${px*4} ${px*3}`}/>
    <text textAnchor="middle" x={(level.calibration_reference.start[0]+level.calibration_reference.end[0])/2} y={(level.calibration_reference.start[1]+level.calibration_reference.end[1])/2-px*5} fontSize={font} stroke="white" strokeWidth={px*3} paintOrder="stroke">Réf. {level.calibration_reference.metres.toLocaleString('fr-FR')} m</text></g>}
   {demo&&!level.calibration_reference&&<g fill="none" stroke="#9aa8b9" strokeWidth={px*.8} pointerEvents="none"><path d="M0 -1H24 M0 -1.18V-.82 M24 -1.18V-.82 M25 0V14 M24.82 0H25.18 M24.82 14H25.18"/><text x="12" y="-1.16" textAnchor="middle" fill="#78869a" stroke="none" fontSize={font*.9}>24,00 m</text><text transform="translate(25.3 7) rotate(90)" textAnchor="middle" fill="#78869a" stroke="none" fontSize={font*.9}>14,00 m</text></g>}
   {draft&&<g pointerEvents="none" stroke="#fe6c02" strokeWidth={px*1.5} fill="#fe6c0210">{tool==='room'||tool==='furniture'?<rect x={Math.min(draft[0],cursor[0])} y={Math.min(draft[1],cursor[1])} width={Math.abs(draft[0]-cursor[0])} height={Math.abs(draft[1]-cursor[1])}/>:<line x1={draft[0]} y1={draft[1]} x2={cursor[0]} y2={cursor[1]}/>}<circle cx={draft[0]} cy={draft[1]} r={px*4} fill="#fff"/></g>}
  </svg>
  <div className="canvas-ident"><span>PLAN D’IMPLANTATION</span><b>{level.level_id}</b><small>{level.source?.ext==='.pdf'&&`Page ${level.source.page} · `}{level.calibrated?'Unités : mètres':'Échelle à calibrer'}</small></div>
  <div className="canvas-compass"><Navigation size={20}/><span>N</span></div>
  {coverage&&<div className="coverage-key"><i style={{background:LOTS[activeLot].color}}/>{selection?.kind==='device'?'Couverture de la sélection':LOTS[activeLot].name}<span>indicative</span></div>}
  <div className="canvas-view-tools"><button aria-label="Zoom arrière" onClick={()=>zoom(1.2)}><Minus size={17}/></button><span>{Math.round(29/view.w*100)} %</span><button aria-label="Zoom avant" onClick={()=>zoom(1/1.2)}><Plus size={17}/></button><i/><button aria-label="Ajuster le plan" onClick={fit}><Maximize2 size={17}/></button></div>
  <div className="canvas-coordinate"><Crosshair size={13}/><span>{level.calibrated?`X ${cursor[0].toFixed(2)} · Y ${cursor[1].toFixed(2)} m`:'Échelle à calibrer'}{draft&&level.calibrated&&tool==='measure'&&` · ${Math.hypot(cursor[0]-draft[0],cursor[1]-draft[1]).toFixed(2)} m`}</span></div>
 </div>;
}
