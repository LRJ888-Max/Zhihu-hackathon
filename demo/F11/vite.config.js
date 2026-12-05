import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {marked} from 'marked';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {rules} from '../F3/rules.js';

const backendPort = Number(process.env.KANSHAN_BACKEND_PORT || '8768');
const devOrigin = 'http://127.0.0.1:8767';
const modelPort = Number(process.env.KANSHAN_MODEL_PORT || '8791');
const deepseekOrigin = 'http://127.0.0.1:'+modelPort;
const mailboxSetup = new URL('./assets/mailbox-setup.html', import.meta.url);
const mailboxSetupEn = new URL('./assets/mailbox-setup-en.html', import.meta.url);
const mailboxGuide = {
  name:'kanshan-mailbox-guide',
  transformIndexHtml(html, {path}) {
    const guide = {
      '/assets/mailbox-setup.html': 'mailbox-setup.md',
      '/assets/mailbox-setup-en.html': 'mailbox-setup.en.md'
    }[path];
    if (!guide) return;
    const markdown = readFileSync(new URL('../F15/'+guide, import.meta.url), 'utf8');
    return html.replace('<!-- mailbox-setup -->', ()=>marked.parse(markdown));
  }
};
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
  plugins:[react(),tailwindcss(),mailboxGuide,ruleManifest],
  build:{rollupOptions:{input:[
    fileURLToPath(new URL('./index.html', import.meta.url)),
    fileURLToPath(mailboxSetup),
    fileURLToPath(mailboxSetupEn)
  ]}},
  server:{
    fs:{allow:[fileURLToPath(new URL('../', import.meta.url))]},
    proxy:{
      '/mail-api/zhihu/oauth':{
        target:deepseekOrigin,
        configure(proxy) {
          proxy.on('proxyReq',(forwarded,incoming)=>{
            if (incoming.headers.host === '127.0.0.1:8767') {
              forwarded.setHeader('Host',new URL(devOrigin).host);
            }
          });
        }
      },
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
