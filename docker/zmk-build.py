"""Build every target of a zmk-config's build.yaml, like ZMK's build-user-config workflow.

Runs inside zmkfirmware/zmk-build-arm (see compose.local.yml, service `firmware`).
/zmk-config is the config repo (read-only), /west keeps the west workspace between runs,
/out receives one <artifact>.uf2 (or .bin) per target. Arguments, if any, limit the build
to targets whose artifact name contains one of them.
"""

import hashlib
import os
import shlex
import shutil
import subprocess
import sys

import yaml

CONFIG = '/zmk-config'
WEST = '/west'
OUT = '/out'


def run(cmd, cwd=WEST):
    print('+', ' '.join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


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


def build(t):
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

    owner = os.stat(CONFIG)
    for ext in ('uf2', 'bin'):
        built = os.path.join(build_dir, 'zephyr', f'zmk.{ext}')
        if os.path.exists(built):
            dest = os.path.join(OUT, f"{t['artifact']}.{ext}")
            shutil.copyfile(built, dest)
            os.chown(dest, owner.st_uid, owner.st_gid)
            return dest
    raise SystemExit(f"{t['artifact']}: no zmk.uf2 or zmk.bin in {build_dir}/zephyr")


def main():
    wanted = sys.argv[1:]
    selected = [t for t in targets() if not wanted or any(w in t['artifact'] for w in wanted)]
    if not selected:
        raise SystemExit(f'No build.yaml target matches {wanted}')
    # Docker creates a missing output folder as root; hand it to the config's owner.
    owner = os.stat(CONFIG)
    os.chown(OUT, owner.st_uid, owner.st_gid)
    sync_workspace()
    for dest in [build(t) for t in selected]:
        print('built', dest)


if __name__ == '__main__':
    main()
