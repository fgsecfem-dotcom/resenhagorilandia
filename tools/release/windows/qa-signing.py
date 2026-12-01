"""Prova local dos ganchos NSIS. Nenhum certificado; nunca publique a saída.

Execute com Python 3.11+ para Windows; veja QA.md. Este mesmo script é
executado como assinador de teste pelo makensis via um .cmd temporário.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def record(event, **fields):
    row = json.dumps({'event': event, **fields}, ensure_ascii=True)
    with Path(os.environ['QA_SIGN_LOG']).open('a', encoding='utf-8') as log:
        print(row, file=log)
    print(row, flush=True)


def sign_fake(target):
    assert target.is_file()
    phase = 'setup' if target.name == 'Resenha-Setup.exe' else 'uninstaller'
    previous = sha(target)
    sums_exists = (target.parent / 'SHA256SUMS.txt').exists()
    if os.environ.get('QA_SIGN_FAIL') == phase:
        record('authenticode-falhou', phase=phase, file=target.name, sha256=previous, exit=23,
               sums_exists=sums_exists)
        return 23
    # Muda os bytes, sem fingir que é uma assinatura válida. Um hasher que
    # rode antes deste gancho não pode coincidir com o hash do arquivo final.
    with target.open('ab') as stream:
        stream.write(b'\nRESENHA AUTHENTICODE QA - SEM CERTIFICADO\n')
    record('authenticode', phase=phase, file=target.name, bytes=target.stat().st_size,
           before=previous, after=sha(target), sums_exists=sums_exists)
    return 0


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip', type=Path, help='ZIP de prévia completo, sem EVS')
    parser.add_argument('compiler', type=Path, help='makensis.exe 3.09+')
    parser.add_argument('legacy', type=Path, help='makensis.exe do cache 3.04')
    parser.add_argument('log', type=Path, help='Novo arquivo de evidências JSONL')
    parser.add_argument('--build-root', type=Path, required=True, help='Diretório curto e existente para temporários')
    args = parser.parse_args()
    log = args.log.resolve()
    log.touch(exist_ok=False)
    spec = importlib.util.spec_from_file_location('package_win', Path(__file__).resolve().parents[1] / 'package-win.py')
    assert spec is not None and spec.loader is not None
    pack = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pack)
    os.environ['QA_SIGN_LOG'] = str(log)
    with tempfile.TemporaryDirectory(prefix='.s-', dir=args.build_root.resolve(strict=True)) as temp:
        root = Path(temp)
        os.environ.update(TEMP=temp, TMP=temp)
        cmd = root / 'sign-test.cmd'
        cmd.write_text(f'@echo off\n"{sys.executable}" -B "{Path(__file__).resolve()}" --sign %*\n', encoding='ascii')
        os.environ['RESENHA_SIGNTOOL'] = str(cmd)
        with zipfile.ZipFile(args.zip.resolve(strict=True)) as original:
            original.extractall(root / 'full')
        src = root / 'full/Resenha'
        meta_path = Path('resources/app/package.json')
        runtime_path = Path('Resenha.exe')
        version = json.loads((src / meta_path).read_text(encoding='utf-8'))['version']
        assert (src / runtime_path).stat().st_size > 100_000_000
        assert (src / 'resources/app/main.js').is_file()
        baseline = {p.relative_to(src).as_posix(): sha(p) for p in src.rglob('*') if p.is_file()}

        def evs_fake(payload):
            runtime = payload / runtime_path
            assert not (payload / 'Resenha.exe.sig').exists(), 'forneça um ZIP de prévia sem EVS'
            sidecar = payload / 'Resenha.exe.sig'
            sidecar.write_bytes(b'EVS DE TESTE, invalida e nao publicavel\n')
            record('evs-qa', file=runtime.name, sha256=sha(runtime), sidecar_sha256=sha(sidecar))

        legacy = args.legacy.resolve(strict=True)
        modern = args.compiler.resolve(strict=True)
        for exe in (legacy, modern):
            v = subprocess.check_output([str(exe), '/VERSION'], text=True).strip()
            record('nsis', compiler=str(exe), version=v)
        legacy_probe = subprocess.run([str(legacy), '/X!uninstfinalize "echo teste" = 0'],
                                      text=True, capture_output=True)
        record('nsis-legado-prova', exit=legacy_probe.returncode,
               output=(legacy_probe.stdout + legacy_probe.stderr).strip())
        assert legacy_probe.returncode != 0 and '!uninstfinalize' in legacy_probe.stdout + legacy_probe.stderr

        def events_from(index):
            return [json.loads(line) for line in log.read_text(encoding='utf-8').splitlines()[index:]]

        def check_flow(events, failure):
            expected = [('evs-qa', None), ('authenticode', 'uninstaller'), ('authenticode', 'setup')]
            if failure == 'setup':
                expected[-1] = ('authenticode-falhou', 'setup')
            elif failure == 'uninstaller':
                expected = [expected[0], ('authenticode-falhou', 'uninstaller')]
            assert [(e['event'], e.get('phase')) for e in events] == expected, events
            assert not any(e.get('sums_exists') for e in events), events

        # As falhas controladas usam uma fixture curta; o sucesso usa todo o ECS.
        fixture = root / 'tiny'
        (fixture / meta_path.parent).mkdir(parents=True)
        shutil.copy2(src / meta_path, fixture / meta_path)
        shutil.copy2(Path(os.environ['SystemRoot']) / 'System32/notepad.exe', fixture / runtime_path)
        os.environ['RESENHA_MAKENSIS'] = str(modern)
        for phase in ('uninstaller', 'setup'):
            (fixture / 'Resenha.exe.sig').unlink(missing_ok=True)
            os.environ['QA_SIGN_FAIL'] = phase
            index = len(events_from(0))
            target = root / f'neg-{phase}'
            try:
                pack.release_windows(fixture, target, version, evs=evs_fake)
            except subprocess.CalledProcessError as exc:
                assert exc.returncode != 0 and not list(target.iterdir()), (exc, target)
                check_flow(events_from(index), phase)
                record('falha-sem-artefatos', phase=phase, compiler_exit=exc.returncode, output=[])
            else:
                raise AssertionError(f'{phase}: erro do gancho ignorado')
        del os.environ['QA_SIGN_FAIL']
        index = len(events_from(0))
        output = root / 'positive'
        pack.release_windows(src, output, version, evs=evs_fake)
        events = events_from(index)
        check_flow(events, None)
        setup = output / 'Resenha-Setup.exe'
        zip_path, = output.glob('*.zip')
        sums_file = output / 'SHA256SUMS.txt'
        sums = dict(line.split('  ', 1)[::-1] for line in sums_file.read_text().splitlines())
        assert sums == {p.name: sha(p) for p in (setup, zip_path)}
        assert sums[setup.name] == events[-1]['after'] != events[-1]['before']
        assert events[0]['sha256'] == baseline['Resenha.exe']
        full_hashes = {**baseline, 'Resenha.exe.sig': events[0]['sidecar_sha256']}
        assert full_hashes == {p.relative_to(src).as_posix(): sha(p) for p in src.rglob('*') if p.is_file()}
        with zipfile.ZipFile(zip_path) as archive:
            zip_hashes = {}
            for name in archive.namelist():
                with archive.open(name) as stream:
                    zip_hashes[name.removeprefix('Resenha/')] = hashlib.file_digest(stream, 'sha256').hexdigest()
        assert full_hashes == zip_hashes
        record('sha256-final-conferido', sums=sums, setup_bytes=setup.stat().st_size, zip_files=len(zip_hashes),
               payload_intacto=True, sha_setup_antes_gancho=events[-1]['before'])


if __name__ == '__main__':
    if sys.argv[1:2] == ['--sign']:
        raise SystemExit(sign_fake(Path(sys.argv[-1])))
    run()
