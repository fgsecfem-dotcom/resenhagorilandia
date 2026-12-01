"""Gera uma prévia Windows não assinada a partir desta worktree (não publica)."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORK = ROOT.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--build-root', type=Path, default=WORK, help='Pasta curta para os temporários do NSIS')
    parser.add_argument('--node', default='node')
    parser.add_argument('--qa-profile')
    parser.add_argument('--qa-port', type=int)
    parser.add_argument('--qa-isolate', action='store_true', help='Isola também instalação, atalhos e Registro')
    parser.add_argument('--qa-real-keys', action='store_true', help='Com --qa-isolate: chave real resenha:// (QA com backup/restauração)')
    args = parser.parse_args()
    if os.name != 'nt':
        parser.error('Execute a prévia no Windows.')
    if (args.qa_profile is None) != (args.qa_port is None):
        parser.error('Informe juntos --qa-profile e --qa-port.')
    out = args.output.resolve()
    for name in ('Resenha-Setup.exe', 'SHA256SUMS.txt'):
        if (out / name).exists():
            parser.error(f'A saída já contém {name}. Use uma pasta de saída nova.')
    cli = (ROOT / 'node_modules/electron-builder/cli.js').resolve(strict=True)
    # O mesmo Electron do devDependencies (o que roda os testes), sem baixar nada.
    electron = (ROOT / 'node_modules/electron').resolve(strict=True)
    electron_dist = (electron / 'dist').resolve(strict=True)
    (electron_dist / 'electron.exe').resolve(strict=True)
    electron_version = json.loads((electron / 'package.json').read_text(encoding='utf-8'))['version']
    spec = importlib.util.spec_from_file_location('package_win', HERE / 'package-win.py')
    assert spec is not None and spec.loader is not None
    sys.dont_write_bytecode = True
    pack = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pack)
    compiler = pack.compiler()
    def git(*argv):
        return subprocess.check_output(['git', *argv], cwd=ROOT, text=True).strip()
    version = json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']
    print(f'Commit: {git("rev-parse", "HEAD")}\nVersão: {version}\nWorktree: {ROOT}\nElectron: {electron_dist} ({electron_version})\nNSIS: {compiler}', flush=True)
    if git('status', '--porcelain'):
        print('Atenção: a prévia inclui o conteúdo atual de uma worktree com alterações.', flush=True)
    out.mkdir(parents=True, exist_ok=True)
    # O leitor do Windows não vai no git: compila aqui e confere o SHA-256 esperado (falha o build se divergir).
    subprocess.run([args.node, str(ROOT / 'tools/build-island-helper.js')], cwd=ROOT, check=True)
    env = dict(os.environ, CSC_IDENTITY_AUTO_DISCOVERY='false', RESENHA_MAKENSIS=compiler, RESENHA_NODE=args.node)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    env.setdefault('ELECTRON_BUILDER_CACHE', str(WORK / 'builder-cache'))
    env.setdefault('npm_config_cache', str(WORK / 'npm-cache'))
    build_root = args.build_root.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='.w-', dir=build_root) as tmp:
        build = Path(tmp)
        env.update(TMP=tmp, TEMP=tmp)
        subprocess.run([args.node, str(cli), '--win', 'dir', '--x64', '--publish', 'never',
                        f'--config.electronDist={electron_dist}', f'--config.electronVersion={electron_version}',
                        '--config.npmRebuild=false', f'--config.directories.output={build}'],
                       cwd=ROOT, env=env, check=True)
        cmd = [sys.executable, str(HERE / 'package-win.py'), '--preview', '--source', str(build / 'win-unpacked'), '--output', str(out)]
        if args.qa_profile is not None:
            cmd += ['--qa-profile', args.qa_profile, '--qa-port', str(args.qa_port)]
        if args.qa_isolate:
            cmd += ['--qa-isolate']
        if args.qa_real_keys:
            cmd += ['--qa-real-keys']
        subprocess.run(cmd, cwd=ROOT, env=env, check=True)


if __name__ == '__main__':
    main()
