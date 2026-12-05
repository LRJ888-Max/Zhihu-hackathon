"""Run the built workbench and its APIs on one HTTP port."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
from functools import partial
from getpass import getpass
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ''):
    sys.path.insert(0, str(ROOT))

from F2.model import load_dotenv, model_provider, model_status, opener
from F15.server import LOOPBACK, WEBHOOK, Handler, LocalServer, mail_sessions
from F15 import gmail_oauth
from zhihu import oauth


APP_NAME = 'kanshan-workbench'
DIST = ROOT / 'F11' / 'dist'


class WorkbenchHandler(Handler, SimpleHTTPRequestHandler):
    def origin_allowed(self):
        origins = self.headers.get_all('Origin', [])
        if len(origins) != 1 or not origins[0].isascii():
            return False
        try:
            origin = urlsplit(origins[0])
            if (origin.scheme not in ('http', 'https') or not origin.hostname or origin.username is not None
                    or origins[0] != f'{origin.scheme}://{origin.netloc}'):
                return False
            origin.port  # Reject malformed or out-of-range ports.
        except ValueError:
            return False
        allowed = os.environ.get('KANSHAN_ALLOWED_ORIGINS', '').split(',')
        if any(item.strip() for item in allowed):
            return origins[0].casefold() in {item.strip().casefold() for item in allowed}
        host = self.headers.get('Host', '')
        if self.client_address[0] in LOOPBACK and os.environ.get('KANSHAN_TRUST_PROXY') == '1':
            host = self.headers.get('X-Forwarded-Host', host)
        expected_host = host.split(',', 1)[0].strip()
        return origin.netloc.casefold() == expected_host.casefold()

    def send_head(self):
        path = urlsplit(self.path).path
        if path not in ('/', '/index.html') and not path.startswith('/assets/'):
            self.send_error(404)
            return None
        root = Path(self.directory).resolve()
        requested = Path(self.translate_path(self.path)).resolve()
        if not requested.is_relative_to(root) or (
            path.startswith('/assets/') and not requested.is_relative_to(root/'assets')
        ):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path in (oauth.STATUS, oauth.CALLBACK):
            oauth.handle_get(self, url)
            return
        if path in ('/mail-api'+WEBHOOK, '/mail-api'+gmail_oauth.STATUS, '/mail-api'+gmail_oauth.CALLBACK):
            self.route_api(super().do_GET)
            return
        if path == '/health':
            self.send_json({'app':APP_NAME, 'status':'ready', **self.server.manifest,
                            'modelProvider':model_provider(), 'modelStatus':model_status()})
            return
        SimpleHTTPRequestHandler.do_GET(self)

    def route_api(self, action):
        path = urlsplit(self.path).path
        if not path.startswith('/mail-api/'):
            self.send_error(404)
            return
        self.path = self.path.removeprefix('/mail-api')
        action()

    def do_POST(self):
        path = urlsplit(self.path).path
        if path in (oauth.LOGIN, oauth.LOGOUT):
            oauth.handle_post(self, path)
            return
        self.route_api(super().do_POST)

    def do_OPTIONS(self):
        self.route_api(super().do_OPTIONS)


def manifest_for(directory):
    manifest = json.loads((directory / 'rule-manifest.json').read_text(encoding='utf-8'))
    count = manifest.get('ruleCount')
    pending = manifest.get('pendingRuleCount')
    if not (type(count) is int and count > 0 and type(pending) is int and 0 <= pending <= count):
        raise ValueError('invalid build manifest')
    if not (directory / 'index.html').is_file():
        raise ValueError('missing built workbench')
    return {'ruleCount':count, 'pendingRuleCount':pending}


def running_workbench(url):
    try:
        with opener.open(url+'/health', timeout=2) as response:
            result = json.load(response)
    except (OSError, ValueError):
        return False
    return isinstance(result, dict) and result.get('app')==APP_NAME and result.get('status')=='ready'


def main():
    load_dotenv()
    parser = argparse.ArgumentParser(description='Run the workbench server.')
    parser.add_argument('--host', default=os.environ.get('KANSHAN_HOST', '127.0.0.1'))
    parser.add_argument('--port', type=int, default=os.environ.get('KANSHAN_PORT', '8766'))
    parser.add_argument('--build', action='store_true', help='Build the frontend before starting.')
    model = parser.add_mutually_exclusive_group()
    model.add_argument('--model')
    model.add_argument('--deepseek', action='store_true', help='Use DeepSeek Flash for model requests.')
    model.add_argument('--no-model', action='store_true', help='Use rules and templates only.')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('端口须在 1 至 65535 之间')
    local_host = '127.0.0.1' if args.host == '0.0.0.0' else args.host
    base_url = f'http://{local_host}:{args.port}'
    workbench_url = base_url+'/'
    if running_workbench(base_url):
        print(f'新版工作台已运行 {workbench_url}', flush=True)
        return

    if args.build:
        npm = shutil.which('npm.cmd') if os.name=='nt' else shutil.which('npm')
        if not npm:
            parser.error('需要 Node.js 和 npm 才能构建前端')
        try:
            subprocess.run([npm,'run','build'],cwd=ROOT/'F11',check=True)
        except subprocess.CalledProcessError:
            parser.error('前端构建失败，请查看上方 npm 输出')
    try:
        manifest = manifest_for(DIST)
    except (OSError, ValueError, AttributeError):
        parser.error('缺少有效的前端构建，请加 --build 启动')
    key = os.environ.get('DEEPSEEK_API_KEY', '').strip()
    use_deepseek = args.deepseek or (
        args.model is None and not args.no_model and bool(key)
        and os.environ.get('KANSHAN_MODEL_PROVIDER', 'deepseek') == 'deepseek'
    )
    ollama_model = args.model if args.model is not None else os.environ.get('KANSHAN_OLLAMA_MODEL', 'qwen2.5:0.5b')
    os.environ['KANSHAN_OLLAMA_MODEL'] = '' if args.no_model else ollama_model
    os.environ['KANSHAN_MODEL_PROVIDER'] = 'deepseek' if use_deepseek else 'ollama'
    if use_deepseek:
        if not key and sys.stdin.isatty():
            key = getpass('DeepSeek API key: ').strip()
        if not key:
            parser.error('请提供 DEEPSEEK_API_KEY，或在交互终端输入密钥')
        os.environ['DEEPSEEK_API_KEY'] = key
    factory = partial(WorkbenchHandler, directory=str(DIST))
    try:
        httpd = LocalServer((args.host,args.port),factory)
    except OSError:
        if running_workbench(base_url):
            print(f'新版工作台已运行 {workbench_url}', flush=True)
            return
        parser.error(f'端口 {args.port} 无法绑定，请用 --port 指定可用端口')

    with httpd:
        httpd.manifest = manifest
        threading.Thread(target=mail_sessions.expire_forever,daemon=True).start()
        print(f'新版工作台 {workbench_url}', flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
