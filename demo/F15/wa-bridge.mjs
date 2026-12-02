import {execFileSync} from 'node:child_process';
import {Console} from 'node:console';
import {readdir, unlink} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

globalThis.console = new Console(process.stderr, process.stderr);
const {default: makeWASocket, DisconnectReason, jidNormalizedUser, normalizeMessageContent,
  useMultiFileAuthState} = await import('@whiskeysockets/baileys');
const {default: QRCode} = await import('qrcode');
const {HttpsProxyAgent} = await import('https-proxy-agent');
const {default: pino} = await import('pino');
const {ProxyAgent} = await import('undici');

const authDir = resolve(process.env.KANSHAN_WA_AUTH_DIR ||
  fileURLToPath(new URL('./.whatsapp-auth', import.meta.url)));
const logger = pino({level: 'silent'}, process.stderr);
const send = event => process.stdout.write(JSON.stringify(event)+'\n');
const status = (value, details) => send({type:'status', status:value, ...details});

function httpProxy(value) {
  if (!value?.trim()) return;
  try {
    const url = new URL(value.trim());
    if (['http:', 'https:'].includes(url.protocol)) return url.href;
  } catch {
    // Ignore invalid proxy settings and check the next source.
  }
}

function proxyUrl() {
  for (const name of ['WHATSAPP_PROXY', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY']) {
    const url = httpProxy(process.env[name]);
    if (url) return url;
  }
  if (process.platform !== 'win32') return;
  let settings;
  try {
    settings = execFileSync('reg.exe', ['query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
    {encoding:'utf8', windowsHide:true, timeout:1500, stdio:['ignore','pipe','ignore']});
  } catch {
    return;
  }
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+0x1\s*$/mi.test(settings)) return;
  const server = settings.match(/^\s*ProxyServer\s+REG_SZ[ \t]+([^\r\n]+)/mi)?.[1].trim();
  if (!server) return;
  const entries = server.split(';').map(entry=>entry.trim());
  const host = entries.find(entry=>/^https=/i.test(entry))?.slice(6) ||
    entries.find(entry=>/^http=/i.test(entry))?.slice(5) ||
    entries.find(entry=>!entry.includes('='));
  if (host) return httpProxy(host.includes('://') ? host : 'http://'+host);
}

const proxy = proxyUrl();
const agent = proxy && new HttpsProxyAgent(proxy);
const dispatcher = proxy && new ProxyAgent(proxy);
const contacts = new Map();
const phone = jid => jidNormalizedUser(jid).match(/^([1-9]\d{6,14})@s\.whatsapp\.net$/)?.[1];
const privateJid = jid => /@(s\.whatsapp\.net|lid)$/.test(jid);

function cacheContacts(items) {
  for (const entry of items) {
    const ids = [entry.id, entry.lid, entry.phoneNumber].filter(Boolean).map(jidNormalizedUser);
    for (const id of ids) {
      const previous = contacts.get(id);
      contacts.set(id, {
        name: entry.name || entry.notify || entry.verifiedName || previous?.name,
        digits: ids.map(phone).find(Boolean) || previous?.digits,
      });
    }
  }
}

function toInboxItem(msg, user) {
  const key = msg.key;
  if (!key?.id || !privateJid(key.remoteJid)) return;
  const ids = [key.remoteJidAlt, key.senderPn, key.participantAlt, key.remoteJid]
    .filter(jid=>privateJid(jid)).map(jidNormalizedUser);
  const self = [user?.id, user?.lid, user?.phoneNumber].filter(Boolean).map(jidNormalizedUser);
  if (key.fromMe && !ids.some(jid=>self.includes(jid))) return;
  const m = normalizeMessageContent(msg.message);
  const body = [m?.conversation, m?.extendedTextMessage?.text, m?.imageMessage?.caption,
    m?.documentMessage?.caption].find(value=>typeof value==='string' && value.trim())?.trim();
  const date = new Date(Number(msg.messageTimestamp)*1000);
  if (!body || !Number.isFinite(date.getTime()) || date.getTime() <= 0) return;
  const digits = ids.map(phone).find(Boolean) || ids.map(id=>contacts.get(id)?.digits).find(Boolean);
  const number = digits ? '+'+digits : '';
  const name = msg.pushName || ids.map(id=>contacts.get(id)?.name).find(Boolean) ||
    (key.fromMe ? user?.name : '') || number;
  return {id:key.id, fromName:name || '', phone:number, body:body.slice(0,5000), date:date.toISOString()};
}

function pushMessages(messages, socket, history) {
  if (socket !== sock) return;
  const items = messages.map(msg=>toInboxItem(msg, socket.user)).filter(Boolean);
  items.sort((a,b)=>b.date.localeCompare(a.date));
  if (items.length) send({type:'messages', history, items:history ? items.slice(0,25) : items});
}

let sock;
let retry;
let queue = Promise.resolve();
const writes = new Set();

function serialize(action, command) {
  queue = queue.then(action).catch(()=>{
    stopSocket();
    status('error', {command, error:command === 'disconnect' ? 'WA_DISCONNECT_UNCONFIRMED' : 'WA_BRIDGE_FAILED'});
  });
}

function trackWrite(write) {
  writes.add(write);
  write.then(()=>writes.delete(write), ()=>writes.delete(write));
  return write;
}

function stopSocket() {
  clearTimeout(retry);
  retry = undefined;
  const socket = sock;
  sock = undefined;
  socket?.end();
}

async function clearAuth() {
  await Promise.allSettled([...writes]);
  const files = await readdir(authDir, {withFileTypes:true}).catch(error=>{
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  // Unlink Baileys state files only, even with a user-supplied directory.
  const stateFile = /^(?:creds|(?:pre-key|session|sender-key|app-state-sync-key|app-state-sync-version|lid-mapping|device-list|tctoken|identity-key)-.+)\.json$/;
  await Promise.all(files.filter(file=>!file.isDirectory() && stateFile.test(file.name))
    .map(file=>unlink(join(authDir,file.name))));
  contacts.clear();
}

async function connectSocket() {
  stopSocket();
  status('connecting');
  await Promise.allSettled([...writes]);
  const {state, saveCreds} = await useMultiFileAuthState(authDir);
  let socket;
  socket = makeWASocket({
    auth:{creds:state.creds, keys:{get:state.keys.get, set:data=>(
      socket === sock ? trackWrite(state.keys.set(data)) : Promise.resolve()
    )}},
    logger, markOnlineOnConnect:false,
    ...(agent && {agent, fetchAgent:agent, options:{dispatcher}}),
  });
  sock = socket;
  socket.ev.on('creds.update', ()=>{
    if (socket === sock) trackWrite(saveCreds()).catch(()=>serialize(()=>{
      if (socket !== sock) return;
      stopSocket();
      status('error', {error:'WA_AUTH_WRITE_FAILED'});
    }));
  });
  socket.ev.on('contacts.upsert', items=>{if (socket === sock) cacheContacts(items);});
  socket.ev.on('contacts.update', items=>{if (socket === sock) cacheContacts(items);});
  socket.ev.on('messaging-history.set', ({messages, contacts:items, lidPnMappings})=>{
    if (socket !== sock) return;
    cacheContacts(items);
    cacheContacts((lidPnMappings || []).map(({lid,pn})=>({id:lid, phoneNumber:pn})));
    pushMessages(messages, socket, true);
  });
  socket.ev.on('messages.upsert', ({messages})=>pushMessages(messages, socket, false));
  socket.ev.on('connection.update', update=>serialize(async ()=>{
    if (socket !== sock) return;
    const {qr, connection, lastDisconnect} = update;
    if (connection === 'close') {
      stopSocket();
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        await clearAuth();
        status('disconnected', {reason:'logged_out'});
      } else if ([DisconnectReason.forbidden, DisconnectReason.connectionReplaced,
        DisconnectReason.badSession, DisconnectReason.multideviceMismatch].includes(code)) {
        status('error', {error:'WA_CONNECTION_REJECTED'});
      } else {
        status('connecting', code === DisconnectReason.restartRequired ? {} : {error:'WA_RECONNECTING'});
        retry = setTimeout(()=>serialize(connectSocket),1500);
      }
    } else if (connection === 'open') {
      const digits = phone(socket.user?.id) || phone(socket.user?.phoneNumber);
      status('connected', {account:{name:socket.user?.name || '', phone:digits ? '+'+digits : ''}});
    } else if (qr) {
      const qrDataUrl = await QRCode.toDataURL(qr, {margin:1, width:220});
      status('qr', {qrDataUrl});
    } else if (connection === 'connecting') {
      status('connecting');
    }
  }));
}

async function disconnect() {
  const socket = sock;
  if (socket) {
    let timeout;
    try {
      await Promise.race([socket.logout(), new Promise(resolve=>{timeout = setTimeout(resolve,2000);})]);
    } catch {
      // Clear local session state even if the remote logout fails.
    } finally {
      clearTimeout(timeout);
    }
  }
  stopSocket();
  await clearAuth();
  status('disconnected', {command:'disconnect'});
}

const input = createInterface({input:process.stdin, terminal:false, crlfDelay:Infinity});
input.on('close', ()=>process.exit(0));
process.stdin.on('end', ()=>process.exit(0));
process.stdin.on('close', ()=>process.exit(0));
input.on('line', line=>{
  let command;
  try {
    command = JSON.parse(line)?.cmd;
  } catch {
    return;
  }
  if (command === 'connect') {
    clearTimeout(retry);
    serialize(connectSocket);
  } else if (command === 'disconnect') {
    clearTimeout(retry);
    serialize(disconnect, 'disconnect');
  }
});
