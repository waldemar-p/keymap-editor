"""Build every target of a zmk-config's build.yaml, like ZMK's build-user-config workflow.

Runs inside zmkfirmware/zmk-build-arm (see compose.local.yml, services `firmware` and
`firmware-runner`). /zmk-config is the config repo (read-only), /west keeps the west
workspace between runs, /out receives one <artifact>.uf2 (or .bin) per target;
FIRMWARE_HOST_DIR names /out's folder on the host for the log and the status.

`zmk-build.py [name ...]` builds once; names limit the build to targets whose artifact
name contains one of them. `zmk-build.py --serve` answers POST /build and GET /status
on port 8000 for the editor's API, one build at a time.
"""

import collections
import hashlib
import json
import os
import shlex
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import yaml

CONFIG = '/zmk-config'
WEST = '/west'
OUT = '/out'
OUT_ON_HOST = os.environ.get('FIRMWARE_HOST_DIR', OUT)
PORT = 8000

LOG = collections.deque(maxlen=400)


def log(line):
    print(line, flush=True)
    LOG.append(line)


def run(cmd):
    log('+ ' + ' '.join(cmd))
    proc = subprocess.Popen(
        cmd, cwd=WEST, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace'
    )
    for line in proc.stdout:
        log(line.rstrip('\n'))
    if proc.wait() != 0:
        raise RuntimeError(f'{cmd[0]} {cmd[1]} exited with {proc.returncode}')


def targets():
    with open(os.path.join(CONFIG, 'build.yaml')) as f:
        matrix = yaml.safe_load(f) or {}
    include = list(matrix.get('include') or [])
    for board in matrix.get('board') or []:
        shields = matrix.get('shield') or [None]
        include += [{'board': board, 'shield': shield} for shield in shields]
    for t in include:
        shield = t.get('shield')
        t['artifact'] = t.get('artifact-name') or f"{shield + '-' if shield else ''}{t['board']}-zmk"
    return include


def sync_workspace():
    config_copy = os.path.join(WEST, 'config')
    shutil.rmtree(config_copy, ignore_errors=True)
    shutil.copytree(os.path.join(CONFIG, 'config'), config_copy)
    if not os.path.isdir(os.path.join(WEST, '.west')):
        run(['west', 'init', '-l', config_copy])
    # west update hits the network, so it runs only when the manifest changed.
    with open(os.path.join(config_copy, 'west.yml'), 'rb') as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    stamp = os.path.join(WEST, '.west-yml.sha256')
    if not os.path.exists(stamp) or open(stamp).read() != digest:
        run(['west', 'update', '--fetch-opt=--filter=tree:0'])
        run(['west', 'zephyr-export'])
        with open(stamp, 'w') as f:
            f.write(digest)


def build(t, owner):
    build_dir = os.path.join(WEST, 'build', t['artifact'])
    cmd = ['west', 'build', '-p', 'auto', '-s', 'zmk/app', '-d', build_dir, '-b', t['board']]
    if t.get('snippet'):
        cmd += ['-S', t['snippet']]
    cmd += ['--', f"-DZMK_CONFIG={os.path.join(WEST, 'config')}"]
    if t.get('shield'):
        cmd.append(f"-DSHIELD={t['shield']}")
    if os.path.exists(os.path.join(CONFIG, 'zephyr', 'module.yml')):
        cmd.append(f'-DZMK_EXTRA_MODULES={CONFIG}')
    cmd += shlex.split(t.get('cmake-args') or '')
    run(cmd)

    for ext in ('uf2', 'bin'):
        built = os.path.join(build_dir, 'zephyr', f'zmk.{ext}')
        if os.path.exists(built):
            dest = os.path.join(OUT, f"{t['artifact']}.{ext}")
            shutil.copyfile(built, dest)
            os.chown(dest, owner.st_uid, owner.st_gid)
            log('built ' + os.path.join(OUT_ON_HOST, os.path.basename(dest)))
            return os.path.basename(dest)
    raise RuntimeError(f"{t['artifact']}: no zmk.uf2 or zmk.bin in {build_dir}/zephyr")


def build_all(wanted=()):
    selected = [t for t in targets() if not wanted or any(w in t['artifact'] for w in wanted)]
    if not selected:
        raise RuntimeError(f'No build.yaml target matches {list(wanted)}')
    # Docker creates a missing output folder as root; hand it to the config's owner.
    owner = os.stat(CONFIG)
    os.chown(OUT, owner.st_uid, owner.st_gid)
    sync_workspace()
    return [build(t, owner) for t in selected]


STATE = {'state': 'idle', 'startedAt': None, 'finishedAt': None, 'dir': OUT_ON_HOST, 'files': []}
BUSY = threading.Lock()


def iso_now():
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())


def build_in_background():
    try:
        files = build_all()
        STATE.update(state='success', files=files)
    except Exception as err:
        log(f'error: {err}')
        STATE.update(state='failure')
    finally:
        STATE['finishedAt'] = iso_now()
        BUSY.release()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def status_body(self):
        return {**STATE, 'log': list(LOG)}

    def do_GET(self):
        if self.path != '/status':
            return self.reply(404, {'error': 'not_found'})
        self.reply(200, self.status_body())

    def do_POST(self):
        if self.path != '/build':
            return self.reply(404, {'error': 'not_found'})
        if not BUSY.acquire(blocking=False):
            return self.reply(409, self.status_body())
        LOG.clear()
        STATE.update(state='running', startedAt=iso_now(), finishedAt=None, files=[])
        try:
            threading.Thread(target=build_in_background, daemon=True).start()
        except RuntimeError as err:
            log(f'error: {err}')
            STATE.update(state='failure', finishedAt=iso_now())
            BUSY.release()
        self.reply(202, self.status_body())

    def log_message(self, *args):
        pass


def main():
    if sys.argv[1:] == ['--serve']:
        print(f'firmware runner listening on port {PORT}', flush=True)
        ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()
        return
    try:
        build_all(sys.argv[1:])
    except RuntimeError as err:
        raise SystemExit(str(err))


if __name__ == '__main__':
    main()
