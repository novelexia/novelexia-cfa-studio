import type { Metadata } from 'next';
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import './globals.css';
import '@/components/ai-panel.css';
export const metadata: Metadata = {
 title:'CFA Studio — Novelexia',
 description:'L’atelier de pré-étude CFA Novelexia : implantation, couvertures et liaisons, de la spécification au plan.',
 robots:{index:false,follow:false},
 icons:{icon:'/brand/novelexia-favicon.svg',shortcut:'/brand/novelexia-favicon.svg'},
};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="fr"><body>{children}</body></html>;}
