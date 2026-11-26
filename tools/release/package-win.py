"""Empacota o ZIP do atualizador e o Setup do mesmo win-unpacked, após EVS."""
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def validate_payload(src, version, *, preview):
    meta = json.loads((src / 'resources/app/package.json').read_text(encoding='utf-8'))
    if meta.get('name') != 'resenha' or meta.get('version') != version:
        raise ValueError('Os arquivos do Resenha não têm a versão esperada.')
    if not (src / 'Resenha.exe').is_file() or (src / 'resources/app/test').exists():
        raise ValueError('Layout de release Windows inválido.')
    if (src / 'Resenha-Desinstalar.exe').exists():
        raise ValueError('Resenha-Desinstalar.exe não pertence ao payload do ZIP.')
    sig = src / 'Resenha.exe.sig'
    if not preview and (not sig.is_file() or not sig.stat().st_size):
        raise ValueError('Falta a assinatura EVS (Resenha.exe.sig).')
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


def make_setup(src, setup, version, meta, *, preview, qa_profile=None, qa_port=None):
    file_version = re.fullmatch(r'(\d+)\.(\d+)\.(\d+)(?:[-+].+)?', version)
    if not file_version:
        raise ValueError(f'Versão Windows inválida: {version!r}')
    author = meta.get('author')
    publisher = author.get('name') if isinstance(author, dict) else author
    if not publisher or not re.fullmatch(r"[\w .-]+", publisher) or not re.fullmatch(r'[0-9A-Za-z.+-]+', version):
        raise ValueError('Editor ou versão inválidos para o NSIS.')
    defines = dict(PAYLOAD=src, SETUP=setup, VERSION=version, PUBLISHER=publisher,
                   FILE_VERSION='.'.join((*file_version.groups(), '0')), ICON=ROOT / 'app/icon.ico')
    if preview:
        defines['UNSIGNED_PREVIEW'] = '1'
    if qa_profile:
        defines.update(QA_PROFILE=qa_profile, QA_PORT=str(qa_port))
    if not preview and (signtool := os.environ.get('RESENHA_SIGNTOOL')):
        defines['SIGNTOOL'] = Path(signtool).resolve(strict=True)
    prefix = '/' if os.name == 'nt' else '-'
    subprocess.run([compiler(), prefix + 'INPUTCHARSET', 'UTF8', prefix + 'WX', prefix + 'V2',
                    *(f'{prefix}D{k}={v}' for k, v in defines.items()),
                    str(HERE / 'windows/Resenha.nsi')], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--preview', action='store_true', help='Prévia local sem exigir EVS; não publicar.')
    parser.add_argument('--source', type=Path, help='win-unpacked de teste, apenas com --preview')
    parser.add_argument('--output', type=Path, help='Pasta de teste, apenas com --preview')
    parser.add_argument('--qa-profile', help='Perfil isolado aberto pelo Setup, apenas para QA local')
    parser.add_argument('--qa-port', type=int, help='Porta CDP do perfil isolado')
    args = parser.parse_args()
    if args.preview:
        if args.source is None or args.output is None:
            parser.error('--preview exige --source e --output')
        if args.qa_profile is not None or args.qa_port is not None:
            if not args.qa_profile or not re.fullmatch(r'[a-zA-Z0-9-]+', args.qa_profile) or not 1024 <= (args.qa_port or 0) <= 65535:
                parser.error('Informe juntos --qa-profile (letras, números e hífen) e --qa-port (1024–65535).')
        src, out = args.source.resolve(), args.output.resolve()
        version = json.loads((src / 'resources/app/package.json').read_text(encoding='utf-8'))['version']
    else:
        if any(v is not None for v in (args.source, args.output, args.qa_profile, args.qa_port)):
            parser.error('As opções de teste exigem --preview')
        from common import WIN, OUT, V
        src, out, version = (WIN / 'win-unpacked').resolve(), OUT.resolve(), V
    meta = validate_payload(src, version, preview=args.preview)
    zip_name = f'Resenha-{version}-Windows-x64.zip'
    names = ('Resenha-Setup.exe', zip_name, 'SHA256SUMS.txt')
    out.mkdir(parents=True, exist_ok=True)
    for name in names:
        if (out / name).exists():
            raise FileExistsError(out / name)
    with tempfile.TemporaryDirectory(prefix='.resenha-windows-', dir=out) as tmp:
        tmp = Path(tmp)
        with zipfile.ZipFile(tmp / zip_name, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for file in sorted(src.rglob('*')):
                if file.is_file():
                    archive.write(file, 'Resenha/' + file.relative_to(src).as_posix())
        make_setup(src, tmp / names[0], version, meta, preview=args.preview,
                   qa_profile=args.qa_profile, qa_port=args.qa_port)
        with (tmp / 'SHA256SUMS.txt').open('w', encoding='utf-8', newline='\n') as sums:
            for name in (zip_name, names[0]):
                file = tmp / name
                with file.open('rb') as stream:
                    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
                print(f'{digest}  {name}', file=sums)
                print(name, file.stat().st_size, 'bytes', digest)
        for name in names:
            (tmp / name).rename(out / name)
    if args.preview:
        print('PRÉVIA LOCAL: não publicar. Sem EVS, o Spotify não toca.')


if __name__ == '__main__':
    main()
