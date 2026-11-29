import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath,URL} from 'node:url';
export default defineConfig({
 plugins:[react()],
 resolve:{alias:{'@':fileURLToPath(new URL('.',import.meta.url))}},
 server:{proxy:{'/api':process.env.CFA_DEV_API_ORIGIN||'http://127.0.0.1:8000'}},
 build:{outDir:'dist',sourcemap:false,target:'es2022'},
});
