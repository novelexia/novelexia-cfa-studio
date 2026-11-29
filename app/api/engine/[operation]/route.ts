import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '@/app/chatgpt-auth';
const ALLOWED=new Set(['generate','route','rooms','add','import','export']);
export async function POST(request:Request,{params}:{params:Promise<{operation:string}>}){
 const user=await getChatGPTUser();if(!user)return Response.json({error:'Connexion requise.'},{status:401});
 if(request.headers.get('origin')!==new URL(request.url).origin)return Response.json({error:'Origine refusée.'},{status:403});
 const {operation}=await params;if(!ALLOWED.has(operation))return Response.json({error:'Opération inconnue.'},{status:404});
 const config=env as unknown as Record<string,string|undefined>;
 if(!config.CFA_BACKEND_URL)return Response.json({error:'Le moteur CAO Python n’est pas connecté à cette instance. Utilisez les fonctions de revue ou configurez CFA_BACKEND_URL côté serveur.'},{status:503});
 let origin:URL;try{origin=new URL(config.CFA_BACKEND_URL);if(!['https:','http:'].includes(origin.protocol)||origin.username||origin.password)throw Error();}catch{return Response.json({error:'Configuration du moteur invalide.'},{status:503});}
 const max=operation==='import'?26*1024*1024:4*1024*1024;if(Number(request.headers.get('content-length')||0)>max)return Response.json({error:'Requête trop volumineuse.'},{status:413});
 const reader=request.body?.getReader();let bytes=0;const chunks:Uint8Array[]=[];
 if(reader)while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>max){await reader.cancel();return Response.json({error:'Requête trop volumineuse.'},{status:413});}chunks.push(value);}
 const body=new Uint8Array(bytes);let offset=0;for(const c of chunks){body.set(c,offset);offset+=c.length;}
 const headers:Record<string,string>={'Content-Type':request.headers.get('content-type')||'application/json'};if(config.CFA_BACKEND_TOKEN)headers.Authorization=`Bearer ${config.CFA_BACKEND_TOKEN}`;
 try{const target=new URL(`/api/${operation}`,origin);const result=await fetch(target,{method:'POST',headers,body,signal:AbortSignal.timeout(90_000),redirect:'error'});if(!result.ok){let detail='Le moteur CAO a refusé cette opération.';try{const json=await result.json() as {detail?:unknown};if(typeof json.detail==='string')detail=json.detail.slice(0,300);}catch{}return Response.json({error:detail},{status:result.status>=400&&result.status<600?result.status:502});}return new Response(result.body,{status:200,headers:{'Content-Type':result.headers.get('content-type')||'application/octet-stream','Cache-Control':'no-store',...(operation==='export'?{'Content-Disposition':'attachment; filename="CFA-engineering-package.zip"'}:{})}});}catch{return Response.json({error:'Moteur CAO indisponible ou délai dépassé.'},{status:502});}
}
