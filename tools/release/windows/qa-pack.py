"""Monta os dois pacotes descartáveis do ciclo local. Não publicar estas fixtures."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

PROFILE = 'instalador-ciclo'
PACK = Path(__file__).resolve().parents[1] / 'package-win.py'


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f'Ajuste a costura do roteiro de QA: {old}')
    return text.replace(old, new)


def prepare(source, out, tmp, version):
    payload = tmp / version
    if source.is_dir():
        shutil.copytree(source, payload)
    else:
        with zipfile.ZipFile(source) as bundle:
            for name in bundle.namelist():
                if not name.startswith('Resenha/') or '..' in Path(name).parts or '\\' in name or ':' in name:
                    raise ValueError('Use só o ZIP local gerado pelo workflow de prévia.')
            bundle.extractall(payload)
        payload /= 'Resenha'
    app = payload / 'resources/app'
    manifest = app / 'package.json'
    meta = json.loads(manifest.read_text(encoding='utf-8'))
    if meta['version'] != '3.0.0':
        raise ValueError('Este roteiro começa na versão 3.0.0.')
    meta['version'] = version
    manifest.write_text(json.dumps(meta), encoding='utf-8')
    manager = app / 'update-manager.js'
    mtext = manager.read_text(encoding='utf-8')
    # O socket do CDP é herdado pelo ajudante e continua ocupado depois que a janela de origem morre:
    # o relançamento usa a outra porta do par 9554/9555 (as portas liberadas para esta tarefa).
    mtext = replace_once(mtext, ".filter(a=>a.startsWith('--profile=')||a==='--compatibility'),info}",
                         ".filter(a=>a.startsWith('--profile=')||a.startsWith('--remote-debugging-port=')||a==='--compatibility').map(a=>a.startsWith('--remote-debugging-port=')?'--remote-debugging-port='+(a.endsWith('9554')?'9555':'9554'):a),info}")
    manager.write_text(mtext, encoding='utf-8')
    helper = app / 'update-helper.js'
    guard = helper.read_text(encoding='utf-8')
    guard = replace_once(guard, "path.join(localAppData, 'Programs', 'Resenha')", f"path.join(localAppData, 'Programs', 'Resenha-{PROFILE}')")
    guard = replace_once(guard, "'Resenha-Desinstalar.exe'", f"'Resenha-{PROFILE}-Desinstalar.exe'")
    guard = replace_once(guard, "Uninstall\\\\Resenha'", f"Uninstall\\\\Resenha-{PROFILE}'")
    helper.write_text(guard, encoding='utf-8')
    main = app / 'main.js'
    text = main.read_text(encoding='utf-8')
    text = replace_once(text, 'const TEST_MODE = !!profileArg;', f'''const TEST_MODE = !!profileArg;
// Costuras somente da fixture: perfil obrigatório e API local de releases.
if (profileArg !== '--profile={PROFILE}') {{ app.exit(89); process.exit(89); }}
process.env.RESENHA_TEST_UPDATE = '1';''')
    text = replace_once(text, 'version:app.getVersion(),log:recordCapture,progress:',
                        "version:app.getVersion(),options:{allowLocal:true,api:'http://127.0.0.1:9552/api'},log:recordCapture,progress:")
    # O host HTTP usa 9553; não deixa o HTTPS adicional abrir 9623.
    text = replace_once(text, 'const tls = await mobileTLS(', 'throw new Error("HTTPS móvel desativado no QA local");\n    const tls = await mobileTLS(')
    # O primeiro update segura o ACK até o timeout real; o segundo só até a leitura do HKCU.
    text = replace_once(text, "ipcMain.handle('update:ready',async()=>{if(app.isPackaged){", '''ipcMain.handle('update:ready',async()=>{if(app.isPackaged){
 if (app.getVersion()==='3.0.1' && process.argv.some(a=>a.startsWith('--updated='))) {
   const gate = path.join(DATA_DIR,'qa-hold-ack');
   if (fs.existsSync(gate)) recordCapture('qa-renderer-waiting-to-ack',{pid:process.pid});
   while (fs.existsSync(gate)) await new Promise(r=>setTimeout(r,100));
 }
''')
    main.write_text(text, encoding='utf-8')
    print(f'Fixture {version}: {source}', flush=True)
    target = out / version
    if version == '3.0.0':
        subprocess.run([sys.executable, str(PACK), '--preview', '--source', str(payload), '--output', str(target),
                        '--qa-profile', PROFILE, '--qa-port', '9551', '--qa-isolate'], check=True)
    else:
        # O atualizador só precisa do ZIP e do manifesto da nova versão.
        spec = importlib.util.spec_from_file_location('package_win', PACK)
        pack = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(pack)
        target.mkdir()
        archive = target / f'Resenha-{version}-Windows-x64.zip'
        pack.write_payload_zip(payload, archive)
        with archive.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        (target / 'SHA256SUMS.txt').write_text(f'{digest}  {archive.name}\n', encoding='ascii')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Uso: python qa-pack.py <win-unpacked ou ZIP local 3.0.0> <pasta de saída nova>')
    source, out = map(lambda p: Path(p).resolve(), sys.argv[1:])
    out.mkdir(parents=True)
    # NSIS antigo não abre payload com caminhos absolutos acima de MAX_PATH.
    with tempfile.TemporaryDirectory(prefix='.qa-', dir=tempfile.gettempdir()) as temp, ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda version: prepare(source, out, Path(temp), version), ('3.0.0', '3.0.1')))
