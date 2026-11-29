import {useState} from 'react';
import {Plus, Route, Trash2} from 'lucide-react';
import {type CablePath, type Device, type Level, type Point3} from '../lib/scene';

import {lightingControl,lightingRun} from '../lib/routing';

type VertexProps = {points:Point3[];start:Point3;end:Point3;onChange:(points:Point3[])=>void;minimum?:number;maximum:number};

export function RoutePoints({points,start,end,onChange,minimum=0,maximum}:VertexProps) {
  return <div className="route-points">
    {points.map((point,i)=><div className="route-point" key={i}>
      {(['X','Y','Z'] as const).map((axis,j)=><label key={axis}>{axis} (m)
        <input aria-label={`Point ${i+1} · ${axis} (m)`} type="number" step="any" min={-1000000} max={1000000} required
          key={point[j]} defaultValue={Number(point[j].toFixed(4))} onBlur={event=>{
            const input=event.currentTarget;
            if(input.validity.valid && input.valueAsNumber!==Number(point[j].toFixed(4))) {
              const next:[number,number,number]=[...point];next[j]=input.valueAsNumber;
              onChange(points.map((p,n)=>n===i?next:p));
            } else input.value=String(Number(point[j].toFixed(4)));
          }}/></label>)}
      <button type="button" className="icon-button" disabled={points.length<=minimum}
        aria-label={`Supprimer le point ${i+1}`} onClick={()=>onChange(points.filter((_,n)=>n!==i))}><Trash2 size={14}/></button>
    </div>)}
    <button type="button" className="button subtle" disabled={points.length>=maximum} onClick={()=>{
      const before=minimum ? points[points.length-2] : points.at(-1)??start;
      const after=minimum ? points[points.length-1] : end;
      const middle=before.map((n,j)=>(n+after[j])/2) as Point3;
      onChange(minimum?[...points.slice(0,-1),middle,after]:[...points,middle]);
    }}><Plus size={14}/>Ajouter un point de passage</button>
  </div>;
}

export function CableRouteEditor({device,level,onSave}:{device:Device;level:Level;onSave:(path:CablePath|null)=>void}) {
  const [editing,setEditing]=useState(false);
  const [targetId,setTargetId]=useState('');
  const [via,setVia]=useState<Point3[]>([]);
  const light=lightingRun(level,device),targets=level.devices.filter(d=>light?lightingControl(d):d.symbol_code==='RACK');
  const target=targets.find(r=>r.id===targetId);
  if(!device.cable.type || device.symbol_code==='RACK')return null;
  if(!editing)return <div className="route-actions">
    <small>{device.cable.override?'Tracé personnalisé':'Tracé automatique'}</small>
    <button type="button" className="button subtle" disabled={!level.calibrated||!targets.length} onClick={()=>{
      setTargetId(device.cable.override?.target_id??device.cable.target_control??device.cable.target_rack??targets[0].id);
      setVia(device.cable.override?.via??device.cable.route.slice(1,-1));setEditing(true);
    }}><Route size={15}/>Modifier le tracé</button>
    {device.cable.override&&<button className="text-button" onClick={()=>onSave(null)}>Revenir au tracé automatique</button>}
  </div>;
  return <div className="route-editor">
    <label className="field"><span>{light?'Commande de destination':'Baie de destination'}</span><select value={targetId} onChange={e=>setTargetId(e.target.value)}>
      {targets.map(r=><option key={r.id}>{r.id}</option>)}</select></label>
    {target&&<RoutePoints points={via} maximum={1998} start={[device.position.x,device.position.y,device.position.z]}
      end={[target.position.x,target.position.y,target.position.z]} onChange={setVia}/>}
    <div className="route-actions"><button type="button" className="button primary" disabled={!target}
      onClick={()=>{onSave({target_id:targetId,via});setEditing(false);}}>Appliquer le tracé</button>
      <button type="button" className="text-button" onClick={()=>setEditing(false)}>Annuler</button></div>
  </div>;
}
