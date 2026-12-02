import {StrictMode,Suspense,lazy} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/chakra-petch/latin-400.css';
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import './styles.css';
import '@/components/ai-panel.css';
import '@/components/accounts.css';
import AccountGate from '@/components/AccountGate';
import {WorkspaceFrame} from '@/components/AccountMenu';
import DashboardView from '@/components/DashboardView';
import AccountView from '@/components/AccountView';
import AdminView from '@/components/AdminView';
import Studio from '@/components/Studio';
const StudiesPage=lazy(()=>import('@/components/studies/StudiesPage'));

if(import.meta.env.VITE_VISUAL_PREVIEW==='1') {
 const {installPreviewAPI}=await import('@/lib/preview-api');
 installPreviewAPI();
}
function Application() {
 const path=window.location.pathname.replace(/\/$/,'')||'/';
 if(path==='/etudes')return <Suspense fallback={<main>Ouverture des études…</main>}><StudiesPage/></Suspense>;
 if(path==='/studio'||(path==='/'&&import.meta.env.VITE_VISUAL_PREVIEW==='1'))return <Studio/>;
 if(path==='/account')return <AccountView/>;
 if(path==='/admin')return <AdminView/>;
 if(['/','/dashboard','/login','/activate'].includes(path))return <DashboardView/>;
 return <WorkspaceFrame><div className="account-content"><h1>Cette page n’existe pas.</h1><p><a href="/dashboard">Revenir à mes projets</a></p></div></WorkspaceFrame>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><AccountGate><Application/></AccountGate></StrictMode>);
