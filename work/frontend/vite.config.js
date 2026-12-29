import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
 plugins:[react()],
 build:{assetsDir:'static',sourcemap:false,assetsInlineLimit:0},
 server:{host:'127.0.0.1',port:5173,proxy:{'/v1':'http://127.0.0.1:8480'}},
});
