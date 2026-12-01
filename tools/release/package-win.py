"""Empacota o ZIP do atualizador e o Setup do mesmo win-unpacked."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def validate_payload(src, version):
    meta = json.loads((src / 'resources/app/package.json').read_text(encoding='utf-8'))
    if meta.get('name') != 'resenha' or meta.get('version') != version:
        raise ValueError('Os arquivos do Resenha não têm a versão esperada.')
    if not (src / 'Resenha.exe').is_file() or (src / 'resources/app/test').exists():
        raise ValueError('Layout de release Windows inválido.')
    if (src / 'Resenha-Desinstalar.exe').exists():
        raise ValueError('Resenha-Desinstalar.exe não pertence ao payload do ZIP.')
    return meta


def compiler():
    if configured := os.environ.get('RESENHA_MAKENSIS'):
        return str(Path(configured).resolve(strict=True))
    if standard := shutil.which('makensis'):
        return standard
    for env in ('ProgramFiles(x86)', 'ProgramFiles'):
        if env in os.environ and (exe := Path(os.environ[env]) / 'NSIS/makensis.exe').is_file():
            return str(exe)
    raise FileNotFoundError('Instale NSIS 3 ou informe RESENHA_MAKENSIS (caminho do makensis.exe).')


def signing_tool(makensis, *, preview):
    if preview or not (configured := os.environ.get('RESENHA_SIGNTOOL')):
        return None
    prefix = '/' if os.name == 'nt' else '-'
    version = subprocess.check_output([makensis, prefix + 'VERSION'], text=True).strip()
    match = re.match(r'v?(\d+)\.(\d+)', version)
    if not match or tuple(map(int, match.groups())) < (3, 9):
        raise RuntimeError(f'Authenticode requer NSIS 3.09+ (!uninstfinalize); encontrado: {version!r}. '
                           'Aponte RESENHA_MAKENSIS para o compilador compatível.')
    return Path(configured).resolve(strict=True)


def payload_instructions(src):
    files = [(file, file.stat().st_size) for file in sorted(src.rglob('*')) if file.is_file()]
    total = max(1, sum(size for _, size in files))
    copied = last = 0
    parent = None
    lines = ['; Gerado de win-unpacked. O ZIP usa a mesma árvore.']
    for file, size in files:
        relative = str(file.relative_to(src)).replace('/', '\\')
        if '${' in relative or any(c in relative for c in (chr(13), chr(10), '"')):
            raise ValueError(f'Nome incompatível com NSIS: {file.name!r}')
        if file.parent != parent:
            subdir = relative.rpartition('\\')[0].replace('$', '$$')
            lines.append('SetOutPath "$Stage' + ('\\' + subdir if subdir else '') + '"')
            parent = file.parent
        # File lê o caminho de origem literalmente; só o destino é expandido no runtime.
        target = ' "/oname=' + file.name.replace('$', '$$') + '"' if '$' in file.name else ''
        lines.append(f'File{target} "${{PAYLOAD}}\\{relative}"')
        copied += size
        percent = copied * 90 // total
        if percent >= last + 5 and percent < 90:
            lines.append(f'!insertmacro Extracted {percent}')
            last = percent
    lines.append('!insertmacro Extracted 90')
    return '\n'.join(lines) + '\n'


def make_setup(src, setup, version, meta, *, makensis, signtool, qa_profile=None, qa_port=None, qa_isolate=False, qa_real_keys=False):
    file_version = re.fullmatch(r'(\d+)\.(\d+)\.(\d+)(?:[-+].+)?', version)
    if not file_version:
        raise ValueError(f'Versão Windows inválida: {version!r}')
    author = meta.get('author')
    publisher = author.get('name') if isinstance(author, dict) else author
    if not publisher or not re.fullmatch(r"[\w .-]+", publisher) or not re.fullmatch(r'[0-9A-Za-z.+-]+', version):
        raise ValueError('Editor ou versão inválidos para o NSIS.')
    windows = HERE / 'windows'
    with tempfile.TemporaryDirectory(prefix='setup-ui-', dir=setup.parent) as build:
        build = Path(build)
        ui = build / 'Resenha-SetupUI.exe'
        subprocess.run([os.environ.get('RESENHA_NODE', 'node'), str(windows / 'build-setup-ui.js'), str(ui)], check=True)
        payload = build / 'Payload.nsh'
        payload.write_text(payload_instructions(src), encoding='utf-8-sig')
        defines = dict(PAYLOAD=src, PAYLOAD_NSH=payload, SETUP=setup, SETUP_UI=ui, VERSION=version,
                       PUBLISHER=publisher, FILE_VERSION='.'.join((*file_version.groups(), '0')),
                       ICON=ROOT / 'app/icon.ico', LOGO=ROOT / 'app/icon.png', FONT=ROOT / 'app/fonts/Figtree-variable.ttf')
        if qa_profile:
            defines.update(QA_PROFILE=qa_profile, QA_PORT=str(qa_port))
        if qa_isolate:
            if not qa_profile or not re.fullmatch(r'instalador-[a-zA-Z0-9-]+', qa_profile):
                raise ValueError('Um Setup isolado exige um perfil instalador-<nome>.')
            defines['QA_ISOLATE'] = '1'
        if qa_real_keys:
            if not qa_isolate:
                raise ValueError('--qa-real-keys exige --qa-isolate.')
            defines['QA_REAL_KEYS'] = '1'
        if signtool:
            defines['SIGNTOOL'] = signtool
        prefix = '/' if os.name == 'nt' else '-'
        subprocess.run([makensis, prefix + 'INPUTCHARSET', 'UTF8', prefix + 'WX', prefix + 'V2',
                        *(f'{prefix}D{k}={v}' for k, v in defines.items()),
                        str(windows / 'Resenha.nsi')], check=True)


def write_payload_zip(src, output):
    # Alguns binários oficiais do Electron têm data anterior a 1980 (limite do ZIP).
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as archive:
        for file in sorted(src.rglob('*')):
            if file.is_file():
                archive.write(file, 'Resenha/' + file.relative_to(src).as_posix())


def package_windows(src, out, version, *, preview, qa_profile=None, qa_port=None, qa_isolate=False, qa_real_keys=False):
    zip_name = f'Resenha-{version}-Windows-x64.zip'
    names = ('Resenha-Setup.exe', zip_name, 'SHA256SUMS.txt')
    for name in names:
        if (out / name).exists():
            raise FileExistsError(out / name)
    makensis = compiler()
    signtool = signing_tool(makensis, preview=preview)
    meta = validate_payload(src, version)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.resenha-windows-', dir=out) as tmp:
        tmp = Path(tmp)
        print('== Montagem do Setup e ganchos Authenticode configurados', flush=True)
        make_setup(src, tmp / names[0], version, meta, makensis=makensis, signtool=signtool,
                   qa_profile=qa_profile, qa_port=qa_port, qa_isolate=qa_isolate, qa_real_keys=qa_real_keys)
        write_payload_zip(src, tmp / zip_name)
        print('== SHA256 dos pacotes finais (Windows)', flush=True)
        with (tmp / 'SHA256SUMS.txt').open('w', encoding='utf-8', newline='\n') as sums:
            for name in (zip_name, names[0]):
                file = tmp / name
                with file.open('rb') as stream:
                    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
                print(f'{digest}  {name}', file=sums)
                print(name, file.stat().st_size, 'bytes', digest)
        for name in names:
            (tmp / name).rename(out / name)


def release_windows(src, out, version):
    package_windows(src, out, version, preview=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preview', action='store_true', help='Prévia local, sem Authenticode; não publicar.')
    parser.add_argument('--source', type=Path, help='win-unpacked de teste, apenas com --preview')
    parser.add_argument('--output', type=Path, help='Pasta de teste, apenas com --preview')
    parser.add_argument('--qa-profile', help='Perfil isolado aberto pelo Setup, apenas para QA local')
    parser.add_argument('--qa-port', type=int, help='Porta CDP do perfil isolado')
    parser.add_argument('--qa-isolate', action='store_true', help='Isola também instalação, atalhos e Registro; perfil instalador-* obrigatório')
    parser.add_argument('--qa-real-keys', action='store_true', help='Com --qa-isolate: usa a chave real resenha:// e as chaves de avisos (o roteiro de QA faz backup/restauração)')
    args = parser.parse_args()
    if args.preview:
        if args.source is None or args.output is None:
            parser.error('--preview exige --source e --output')
        if args.qa_profile is not None or args.qa_port is not None:
            if not args.qa_profile or not re.fullmatch(r'[a-zA-Z0-9-]+', args.qa_profile) or not 1024 <= (args.qa_port or 0) <= 65535:
                parser.error('Informe juntos --qa-profile (letras, números e hífen) e --qa-port (1024–65535).')
        src, out = args.source.resolve(), args.output.resolve()
        version = json.loads((src / 'resources/app/package.json').read_text(encoding='utf-8'))['version']
        if args.qa_isolate and not (args.qa_profile or '').startswith('instalador-'):
            parser.error('--qa-isolate exige --qa-profile instalador-<nome>.')
        package_windows(src, out, version, preview=True, qa_profile=args.qa_profile, qa_port=args.qa_port,
                        qa_isolate=args.qa_isolate, qa_real_keys=args.qa_real_keys)
        print('PRÉVIA LOCAL: não publicar.')
    else:
        if args.qa_isolate or args.qa_real_keys or any(v is not None for v in (args.source, args.output, args.qa_profile, args.qa_port)):
            parser.error('As opções de teste exigem --preview')
        from common import WIN, OUT, V
        src, out, version = (WIN / 'win-unpacked').resolve(), OUT.resolve(), V
        release_windows(src, out, version)


if __name__ == '__main__':
    main()
