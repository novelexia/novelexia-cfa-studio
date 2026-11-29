import {jsPDF} from 'jspdf';
import {CATALOG,LOTS,center,type Scene,type Level,type Point3,type Lot} from './scene';
import {architecturePaths} from './drawing-paths';
import {metricFactor,roomDimensions} from './architecture';
import {basisLabels,estimateProject} from './estimate';

type Format='pdf'|'quote'|'schedule';
const navy='#07152E',slate='#4F6074';
const printable=(s:unknown)=>String(s??'').replace(/[\u202f\u00a0]/g,' ').replace(/[\r\n]/g,' ');
const francs=(n:number)=>printable(Math.round(n).toLocaleString('fr-FR'));
async function wordmark(){
  const img=new Image();
  img.src='/brand/novelexia-horizontal-dark.svg';
  await img.decode();
  const canvas=document.createElement('canvas');
  canvas.width=516;canvas.height=Math.round(516*img.naturalHeight/img.naturalWidth);
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Impossible de préparer le PDF.');
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  return canvas;
}

export async function previewPdf(scene:Scene,format:Format,overlay:boolean):Promise<Blob>{
  const pdf=new jsPDF({orientation:'landscape',unit:'pt',format:'a3',compress:true});
  const width=pdf.internal.pageSize.getWidth(),height=pdf.internal.pageSize.getHeight(),logo=await wordmark();
  pdf.setProperties({title:scene.name,author:'Novelexia CFA Studio'});
  let first=true;
  function page(title:string,subtitle=scene.name){
    if(!first)pdf.addPage();
    first=false;pdf.setFillColor(navy);pdf.rect(0,0,width,66,'F');
    pdf.addImage(logo,'PNG',34,20,155,155*logo.height/logo.width,'novelexia');
    pdf.setTextColor('#FFFFFF');pdf.setFont('helvetica','bold');pdf.setFontSize(17);pdf.text(title,218,32);
    pdf.setFont('helvetica','normal');pdf.setFontSize(10);pdf.text(printable(subtitle).slice(0,145),218,51);
    pdf.setTextColor(navy);
  }
  function table(title:string,columns:[string,number][],rows:(string|number)[][]){
    function start(){
      page(title);pdf.setFillColor('#E7EDF3');pdf.rect(28,86,width-56,25,'F');
      pdf.setTextColor(navy);pdf.setFont('helvetica','bold');pdf.setFontSize(10);
      let x=35;for(const [name,w] of columns){pdf.text(name,x,102);x+=w;}
      pdf.setFont('helvetica','normal');return 128;
    }
    let y=start();
    for(const row of rows){
      const cells=row.map((v,i)=>pdf.splitTextToSize(printable(v),columns[i][1]-10) as string[]);
      const h=Math.max(22,Math.max(...cells.map(c=>c.length))*12+8);
      if(y+h>height-28)y=start();
      let x=35;cells.forEach((lines,i)=>{pdf.text(lines,x,y);x+=columns[i][1];});
      y+=h;pdf.setDrawColor('#E7EDF3');pdf.setLineWidth(.5);pdf.line(32,y-12,width-32,y-12);
    }
  }
  function plan(level:Level,lot:Lot|null){
    const label=lot?LOTS[lot].name:'Synthèse',devices=level.devices.filter(d=>!lot||d.lot===lot);
    page('CFA Studio · Plan d’implantation',scene.name+' | '+level.level_id+' | '+label);
    pdf.setTextColor('#AB4D16');pdf.setFontSize(11);pdf.text('Pré-étude · Implantation et métrés à vérifier.',34,93);
    const paths=architecturePaths(level),img=overlay?level.base_image:null;
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    function include(x:number,y:number){minX=Math.min(x,minX);minY=Math.min(y,minY);maxX=Math.max(x,maxX);maxY=Math.max(y,maxY);}
    for(const wall of level.architecture.walls){include(wall.p1[0],wall.p1[1]);include(wall.p2[0],wall.p2[1]);}
    for(const path of [...paths,...level.cable_trays])for(const [x,y] of path.points)include(x,y);
    for(const d of level.devices){include(d.position.x,d.position.y);for(const [x,y] of d.cable.route)include(x,y);}
    if(img){include(img.x,img.y);include(img.x+img.width,img.y+img.height);}
    if(!Number.isFinite(minX)){include(0,0);include(1,1);}
    const scale=Math.min(840/Math.max(1,maxX-minX),600/Math.max(1,maxY-minY));
    const tx=(x:number)=>45+(x-minX)*scale,ty=(y:number)=>132+(y-minY)*scale;
    function stroke(points:Point3[],color:string,lineWidth:number){
      pdf.setDrawColor(color);pdf.setLineWidth(lineWidth);
      for(let i=1;i<points.length;i++)pdf.line(tx(points[i-1][0]),ty(points[i-1][1]),tx(points[i][0]),ty(points[i][1]));
    }
    if(img){
      pdf.saveGraphicsState();pdf.setGState(pdf.GState({opacity:.24}));
      pdf.addImage(img.data,'PNG',tx(img.x),ty(img.y),img.width*scale,img.height*scale,'source-'+scene.levels.indexOf(level));
      pdf.restoreGraphicsState();
    }
    for(const path of paths)stroke(path.points,path.layer==='MOBILIER'||path.layer==='LOCAUX'?'#A7B6C4':'#536B82',.85);
    for(const wall of level.architecture.walls)stroke([wall.p1,wall.p2],'#344358',1.8);
    for(const tray of level.cable_trays)stroke(tray.points,'#C47C39',1.25);
    for(const room of level.architecture.rooms){
      const [x,y]=center(room),factor=metricFactor(level);
      pdf.setTextColor(slate);pdf.setFontSize(8);pdf.text(printable(room.name),tx(x),ty(y)-8,{align:'center'});
      if(factor){pdf.setFontSize(6.5);pdf.text((level.calibrated?'':'~ ')+roomDimensions(room,factor).map(n=>n.toFixed(1)).join(' × ')+' m',tx(x),ty(y)+1,{align:'center'});}
    }
    if(lot){pdf.setLineDashPattern([2,3],0);for(const d of devices)stroke(d.cable.route,LOTS[d.lot].color,.5);pdf.setLineDashPattern([],0);}
    for(const d of devices){
      const {x,y}=d.position,color=LOTS[d.lot].color;
      pdf.setFillColor('#FFFFFF');pdf.setDrawColor(color);pdf.setLineWidth(1);pdf.circle(tx(x),ty(y),6.5,'FD');
      pdf.setTextColor(color);pdf.setFontSize(5.8);pdf.text(CATALOG[d.symbol_code].glyph,tx(x),ty(y)+2,{align:'center'});
      if(lot){pdf.setFontSize(6);pdf.text(d.id,tx(x)+8,ty(y)-3);}
    }
    pdf.setTextColor(navy);pdf.setFontSize(13);pdf.text('Équipements par lot',935,134);
    let y=165;
    for(const [key,item] of Object.entries(LOTS)){
      const qty=devices.filter(d=>d.lot===key).length;if(!qty)continue;
      pdf.setFillColor(item.color);pdf.rect(936,y-7,8,8,'F');pdf.setFontSize(10);
      pdf.text(item.name,952,y);pdf.text(String(qty),width-38,y,{align:'right'});y+=22;
    }
    if(!level.reviewed||!level.calibrated){pdf.setTextColor(slate);pdf.setFontSize(10);pdf.text('Brouillon · Géométrie ou échelle à confirmer.',35,height-35);}
  }
  const quote=estimateProject(scene),settings=quote.settings;
  if(format==='pdf')for(const level of scene.levels){
    plan(level,null);
    for(const key of Object.keys(LOTS) as Lot[])if(level.devices.some(d=>d.lot===key))plan(level,key);
  }
  if(format==='quote'){
    const rows:(string|number)[][]=[...quote.rows,...quote.extras].map(r=>[r.label,r.reference||'À spécifier',r.qty,francs(r.unit_xof),francs(r.material),francs(r.labour),[basisLabels[r.basis],r.source_name,r.price_date].filter(Boolean).join(' · ')]);
    rows.push(['Fournitures équipements','','','',francs(quote.supplies),'',''],
      ['Câbles CFA',quote.cableMetres.toFixed(1)+' m','',francs(settings.cable_xof_m),francs(quote.routedCable),'',''],
      ['Câble éclairage · '+quote.lightingMetres.toFixed(2)+' m','Commandes calculées + '+settings.lighting_cable_m+' m saisis','',francs(settings.lighting_cable_xof_m),francs(quote.lightingCable),'',''],
      ['Pose équipements',francs(settings.labour_xof_hour)+' FCFA/h','','','',francs(quote.labour),''],
      ['Étude et plans d’installation',settings.design_hours+' h × '+francs(settings.design_xof_hour)+' FCFA/h','','','',francs(quote.design),''],
      ['Total HT','','','',francs(quote.subtotal),'','FCFA'],['TVA · '+settings.tax_percent+' %','','','',francs(quote.tax),'','FCFA'],
      ['TOTAL TTC','','','',francs(quote.total),'','FCFA'],['Hypothèses de pré-étude','Prix budgétaires à confirmer auprès des fournisseurs du Burkina Faso.','','','','',''],
      ['Liaisons sans métrés',quote.unrouted+' · longueurs à compléter','','','','','']);
    table('Devis estimatif · Burkina Faso · FCFA (XOF)',[['Équipement / prestation',200],['Référence / hypothèse',300],['Qté',40],['PU HT',98],['Matériel HT',115],['Pose / étude HT',130],['Origine du prix',235]],rows);
  }else {
    const rows:(string|number)[][]=[];
    for(const level of scene.levels)for(const r of quote.rows){
      const qty=level.devices.filter(d=>d.symbol_code===r.code).length;
      if(qty)rows.push([level.level_id,LOTS[CATALOG[r.code].lot].name,r.code,r.label,r.reference||'À spécifier',qty]);
    }
    table('Nomenclature des équipements',[['Niveau',100],['Lot',180],['Code',90],['Désignation',280],['Référence prévue',340],['Quantité',120]],rows);
  }
  return pdf.output('blob');
}
