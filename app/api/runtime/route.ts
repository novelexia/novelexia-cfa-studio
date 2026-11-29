import {env} from 'cloudflare:workers';
export async function GET(){const config=env as unknown as Record<string,string|undefined>;return Response.json({cad_backend_configured:!!config.CFA_BACKEND_URL,mode:config.CFA_BACKEND_URL?'connected':'review',version:'0.2.0'},{headers:{'Cache-Control':'no-store'}});}
