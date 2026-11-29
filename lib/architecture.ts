import {invalidate, type Level, type Point3, type Room} from './scene';

export function metricFactor(level: Level): number | null {
  if (level.calibrated) return 1;
  const hint = level.scale_hint;
  if (!hint) return null;
  const length = Math.hypot(hint.end[0]-hint.start[0], hint.end[1]-hint.start[1]);
  return length > 0 ? hint.metres/length : null;
}

export function roomDimensions(room: Room, factor: number) {
  // Measure the footprint parallel and perpendicular to the room's longest wall.
  const points=room.polygon;
  let longest=0,ux=1,uy=0;
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    if(length>longest){longest=length;ux=dx/length;uy=dy/length;}
  }
  const along=points.map(([x,y])=>x*ux+y*uy),across=points.map(([x,y])=>y*ux-x*uy);
  return [Math.max(...along)-Math.min(...along),Math.max(...across)-Math.min(...across)].sort((a,b)=>b-a).map(n=>n*factor);
}

export function calibrateLevel(level: Level, factor: number) {
  if (!Number.isFinite(factor) || factor<=0) throw Error('Cote de calibration invalide.');
  const scale=(p:Point3)=>{p[0]*=factor;p[1]*=factor;};
  for (const wall of level.architecture.walls) {scale(wall.p1);scale(wall.p2);}
  for (const room of level.architecture.rooms) room.polygon.forEach(scale);
  for (const obj of [...level.architecture.doors,...level.architecture.windows??[],...level.architecture.furniture??[]]) {
    scale(obj.position); obj.width*=factor;
    if ('depth' in obj) (obj as {depth:number}).depth*=factor;
  }
  for (const tray of level.cable_trays) tray.points.forEach(scale);
  for (const d of level.devices) {d.position.x*=factor;d.position.y*=factor;}
  const img=level.base_image;
  if(img){img.x*=factor;img.y*=factor;img.width*=factor;img.height*=factor;}
  level.scale_hint=null;level.calibrated=true;level.reviewed=false;invalidate(level);
}

export function cableSummary(level: Level) {
  const cables=level.devices.filter(d=>d.cable.type);
  if (!cables.length) return 'Aucun équipement de ce niveau ne nécessite de liaison vers une baie.';
  const routed=cables.filter(d=>d.cable.calc_length_m!==null);
  const crossings=routed.filter(d=>d.cable.status==='review_penetration').length;
  const messages=[`${routed.length} / ${cables.length} liaisons calculées · ${routed.reduce((n,d)=>n+(d.cable.calc_length_m??0),0).toLocaleString('fr-FR',{maximumFractionDigits:1})} m de câble estimés.`];
  if (routed.length<cables.length) {
    if (!level.devices.some(d=>d.symbol_code==='RACK')) messages.push('Placez une baie de brassage sur ce niveau.');
    if (!level.cable_trays.length) messages.push('Dessinez un chemin de câbles entre les équipements et la baie.');
    if (level.devices.some(d=>d.symbol_code==='RACK') && level.cable_trays.length) messages.push('Reliez les tronçons de chemin de câbles pour atteindre la baie.');
  }
  if (crossings) messages.push(`${crossings} liaison(s) traversent une paroi. Vérifiez sur place le passage du câble.`);
  if(routed.length) messages.push('La nomenclature indique la baie proposée pour chaque liaison.');
  return messages.join(' ');
}
