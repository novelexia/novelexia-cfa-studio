import {type Level,type Point3} from './scene';

type Layer='LOCAUX'|'PORTES'|'FENETRES'|'MOBILIER';
export type DrawingPath={layer:Layer;points:Point3[]};
type XY=[number,number];

export function architecturePaths(level:Level):DrawingPath[] {
  const a=level.architecture;
  const result:DrawingPath[]=a.rooms.map(r=>({layer:'LOCAUX',points:[...r.polygon,r.polygon[0]]}));
  function append(layer:Layer,position:Point3,angle:number,paths:XY[][]){
    const radians=angle*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians);
    for(const path of paths)result.push({layer,points:path.map(([u,v])=>[position[0]+c*u-s*v,position[1]+s*u+c*v,position[2]])});
  }
  const outline=(w:number,h:number):XY[]=>[[-w,-h],[w,-h],[w,h],[-w,h],[-w,-h]];
  for(const door of a.doors){
    const w=door.width,h=w/2,sign=door.swing_side==='right'?1:-1;
    if(door.swing_side==='unknown'){append('PORTES',door.position,door.rotation_deg,[[[-h,0],[h,0]]]);continue;}
    const swing=Array.from({length:13},(_,i):XY=>[-h+w*Math.sin(i*Math.PI/24),sign*w*Math.cos(i*Math.PI/24)]);
    append('PORTES',door.position,door.rotation_deg,[[[-h,0],[-h,sign*w]],swing]);
  }
  for(const win of a.windows??[]){
    const w=win.width/2;
    append('FENETRES',win.position,win.rotation_deg,[outline(w,.07),[[-w,0],[w,0]]]);
  }
  for(const obj of a.furniture??[]){
    const w=obj.width/2,h=obj.depth/2,paths=[outline(w,h)];
    if(['bed','sofa','chair','desk','storage'].includes(obj.kind))paths.push([[-w,-h*.45],[w,-h*.45]]);
    if(obj.kind==='sanitary')paths.push(Array.from({length:25},(_,i):XY=>[w*.7*Math.cos(i*Math.PI/12),h*.7*Math.sin(i*Math.PI/12)]));
    append('MOBILIER',obj.position,obj.rotation_deg,paths);
  }
  return result;
}
