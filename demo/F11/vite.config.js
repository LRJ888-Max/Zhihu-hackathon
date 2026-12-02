import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {rules} from '../F3/rules.js';

const backendPort = Number(process.env.KANSHAN_BACKEND_PORT || '8768');
const devOrigin = 'http://127.0.0.1:8767';
const modelPort = Number(process.env.KANSHAN_MODEL_PORT || '8791');
const deepseekOrigin = 'http://127.0.0.1:'+modelPort;
const ruleManifest = {
  name:'kanshan-rule-manifest',
  apply:'build',
  generateBundle() {
    this.emitFile({type:'asset',fileName:'rule-manifest.json',source:JSON.stringify({
      ruleCount:rules.length,
      pendingRuleCount:rules.filter(rule=>rule.businessReview==='pending').length
    })});
  }
};

export default defineConfig({
  envDir:false,
  plugins:[react(),tailwindcss(),ruleManifest],
  server:{
    fs:{allow:[fileURLToPath(new URL('../', import.meta.url))]},
    proxy:{
      '/mail-api/model':{
        target:deepseekOrigin,
        configure(proxy) {
          proxy.on('proxyReq',(forwarded,incoming)=>{
            if (incoming.headers.origin === devOrigin && incoming.headers.host === '127.0.0.1:8767') {
              forwarded.setHeader('Origin',deepseekOrigin);
              forwarded.setHeader('Host',new URL(deepseekOrigin).host);
            }
          });
        }
      },
      '/mail-api':{target:'http://127.0.0.1:'+backendPort, rewrite:path=>path.replace(/^\/mail-api/, '')}
    }
  }
});
