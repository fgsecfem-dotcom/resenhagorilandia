r"""Smoke do Setup completo --qa-isolate. Windows + Pillow + comtypes (requirements-qa.txt). Não usa perfil ou atalhos normais.

Só roda com um Setup gerado com --qa-isolate (pasta Resenha-<perfil>); o de produção instala em Programs\Resenha e é recusado.
Com --real-keys (Setup gerado também com --qa-real-keys) prova a chave real resenha:// e as chaves de avisos do Windows
(br.com.resenha.app e com.lucas.resenha): faz backup antes e restaura no fim."""
import argparse
from contextlib import contextmanager
import ctypes as c
from ctypes import wintypes as w
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.request
import winreg as reg
import zipfile

from PIL import Image, ImageGrab
from comtypes import client

u = c.WinDLL('user32', use_last_error=True)
g = c.WinDLL('gdi32', use_last_error=True)
k = c.WinDLL('kernel32', use_last_error=True)

def api(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f

rect = api(u, 'GetWindowRect', w.BOOL, w.HWND, c.POINTER(w.RECT))
dc = api(u, 'GetDC', w.HDC, w.HWND)
memdc = api(g, 'CreateCompatibleDC', w.HDC, w.HDC)
bitmap = api(g, 'CreateCompatibleBitmap', w.HBITMAP, w.HDC, c.c_int, c.c_int)
select = api(g, 'SelectObject', w.HANDLE, w.HDC, w.HANDLE)
print_window = api(u, 'PrintWindow', w.BOOL, w.HWND, w.HDC, w.UINT)
get_bits = api(g, 'GetDIBits', c.c_int, w.HDC, w.HBITMAP, w.UINT, w.UINT, c.c_void_p, c.c_void_p, w.UINT)
delete = api(g, 'DeleteObject', w.BOOL, w.HANDLE)
delete_dc = api(g, 'DeleteDC', w.BOOL, w.HDC)
release_dc = api(u, 'ReleaseDC', c.c_int, w.HWND, w.HDC)
get_dpi = api(u, 'GetDpiForWindow', w.UINT, w.HWND)
window_pid = api(u, 'GetWindowThreadProcessId', w.DWORD, w.HWND, c.POINTER(w.DWORD))
open_process = api(k, 'OpenProcess', w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
query_process = api(k, 'QueryFullProcessImageNameW', w.BOOL, w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD))
close_handle = api(k, 'CloseHandle', w.BOOL, w.HANDLE)
create_file = api(k, 'CreateFileW', w.HANDLE, w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE)
foreground = api(u, 'GetForegroundWindow', w.HWND)
set_foreground = api(u, 'SetForegroundWindow', w.BOOL, w.HWND)
key_event = api(u, 'keybd_event', None, w.BYTE, w.BYTE, w.DWORD, c.c_size_t)
find_window = api(u, 'FindWindowW', w.HWND, w.LPCWSTR, w.LPCWSTR)
api(u, 'SetProcessDpiAwarenessContext', w.BOOL, w.HANDLE)(-4)


def crop(hwnd):
    box = w.RECT()
    assert rect(hwnd, c.byref(box))
    width, height = box.right - box.left, box.bottom - box.top
    screen = dc(None)
    canvas = memdc(screen)
    bmp = bitmap(screen, width, height)
    previous = select(canvas, bmp)
    try:
        assert print_window(hwnd, canvas, 2), 'PrintWindow falhou'
        select(canvas, previous)
        # BITMAPINFOHEADER (40 bytes); altura negativa dá linhas de cima para baixo.
        import struct
        info = c.create_string_buffer(struct.pack('<IiiHHIIiiII', 40, width, -height, 1, 32, 0, 0, 0, 0, 0, 0))
        data = c.create_string_buffer(width * height * 4)
        assert get_bits(canvas, bmp, 0, height, data, info, 0) == height
        return Image.frombytes('RGB', (width, height), data.raw, 'raw', 'BGRX')
    finally:
        delete(bmp)
        delete_dc(canvas)
        release_dc(None, screen)


def process_path(hwnd):
    pid = w.DWORD()
    window_pid(hwnd, c.byref(pid))
    handle = open_process(0x1000, False, pid.value)
    if not handle:
        return None
    try:
        name = c.create_unicode_buffer(32768)
        length = w.DWORD(len(name))
        return Path(name.value) if query_process(handle, 0, name, c.byref(length)) else None
    finally:
        close_handle(handle)


def wait(label, pred, seconds=20):
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        result = pred()
        if result:
            return result
        time.sleep(.04)
    raise TimeoutError(label)


def reg_exists(key):
    try:
        with reg.OpenKey(reg.HKEY_CURRENT_USER, key):
            return True
    except FileNotFoundError:
        return False


def sha(stream):
    return hashlib.file_digest(stream, 'sha256').hexdigest()


def verify_zip(archive, app):
    with zipfile.ZipFile(archive) as z:
        entries = {n.removeprefix('Resenha/'): n for n in z.namelist() if not n.endswith('/')}
        assert set(entries) == {p.relative_to(app).as_posix() for p in app.rglob('*') if p.is_file()}
        for relative, name in entries.items():
            with z.open(name) as expected, (app / relative).open('rb') as installed:
                assert sha(expected) == sha(installed), relative
    return len(entries)


@contextmanager
def locked(path):
    handle = create_file(str(path), 0x80000000, 1, None, 3, 0, None)
    assert handle != c.c_void_p(-1).value, path
    try:
        yield
    finally:
        close_handle(handle)


def cdp(port):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list', timeout=.4) as response:
            return json.load(response)
    except OSError:
        return None


NOTIFY = r'Software\Microsoft\Windows\CurrentVersion\Notifications\Settings'
REAL_KEYS = [r'Software\Classes\resenha', NOTIFY + r'\br.com.resenha.app', NOTIFY + r'\com.lucas.resenha']


def run_reg(*args):
    return subprocess.run(['reg.exe', *args], capture_output=True, text=True).returncode


def backup_keys(folder):
    saved = {}
    for key in REAL_KEYS:
        if reg_exists(key):
            file = folder / ('backup-' + hashlib.sha256(key.encode()).hexdigest()[:8] + '.reg')
            file.unlink(missing_ok=True)
            assert run_reg('export', 'HKCU\\' + key, str(file), '/y') == 0, key
            saved[key] = file
        else:
            saved[key] = None
    return saved


def restore_keys(saved):
    for key, file in saved.items():
        if reg_exists(key):
            assert run_reg('delete', 'HKCU\\' + key, '/f') == 0, key
        if file:
            assert run_reg('import', str(file)) == 0, key
        assert reg_exists(key) == bool(file), key


def link_aumid(path):
    """AppUserModelID gravado no atalho (propriedade System.AppUserModel.ID), lido pelo Shell."""
    script = "$i=(New-Object -ComObject Shell.Application).NameSpace($env:QA_DIR).ParseName($env:QA_NAME);$i.ExtendedProperty('System.AppUserModel.ID')"
    out = subprocess.run(['powershell.exe', '-NoProfile', '-Command', script], capture_output=True, text=True, encoding='utf-8',
                         env={**os.environ, 'QA_DIR': str(path.parent), 'QA_NAME': path.name})
    assert out.returncode == 0, out.stderr
    return out.stdout.strip()


def read_default(key):
    try:
        with reg.OpenKey(reg.HKEY_CURRENT_USER, key) as handle:
            return reg.QueryValueEx(handle, '')[0]
    except FileNotFoundError:
        return None


def log(event, **data):
    print(json.dumps(dict(event=event, **data), ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('setup', type=Path)
    parser.add_argument('zip', type=Path)
    parser.add_argument('evidence', type=Path)
    parser.add_argument('--profile', default='instalador-r6')
    parser.add_argument('--port', default=9551, type=int)
    parser.add_argument('--real-keys', action='store_true', help='Setup com --qa-real-keys: prova a chave real resenha:// e as de avisos, com backup/restauração.')
    parser.add_argument('--probe', action='store_true', help='Só abre a tela, testa Tab/Esc e cancela.')
    args = parser.parse_args()
    profile, setup, evidence = args.profile, args.setup.resolve(), args.evidence.resolve()
    assert profile.startswith('instalador-') and all(x.isascii() and (x.isalnum() or x == '-') for x in profile)
    evidence.mkdir(parents=True, exist_ok=True)
    appdata = Path(os.environ['APPDATA'])
    programs = Path(os.environ['LOCALAPPDATA']) / 'Programs'
    name = 'Resenha-' + profile
    install = programs / name
    uninstaller = programs / (name + '-Desinstalar.exe')
    data = appdata / name
    home_data = Path.home() / ('.resenha-' + profile)
    protocol = r'Software\Classes\resenha' if args.real_keys else rf'Software\Classes\resenha-{profile}'
    new_notify, old_notify = REAL_KEYS[1], REAL_KEYS[2]
    uninstall_key = rf'Software\Microsoft\Windows\CurrentVersion\Uninstall\{name}'
    output = subprocess.check_output(['powershell.exe','-NoProfile','-Command',
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;@{programs=[Environment]::GetFolderPath('Programs');desktop=[Environment]::GetFolderPath('DesktopDirectory')}|ConvertTo-Json -Compress"], encoding='utf-8')
    locations = json.loads(output)
    menu_dir = Path(locations['programs']) / name
    menu = menu_dir / 'Resenha.lnk'
    shortcut = Path(locations['desktop']) / (name + '.lnk')
    untouched = Path(locations['programs']) / 'Resenha.lnk'
    fingerprint = lambda: hashlib.sha256(untouched.read_bytes()).hexdigest() if untouched.exists() else None
    protected = fingerprint()
    paths = [install, uninstaller, data, home_data, menu_dir, shortcut]
    keys = [uninstall_key] if args.real_keys else [uninstall_key, protocol]
    assert not any(p.exists() for p in paths) and not any(map(reg_exists, keys)) and cdp(args.port) is None, 'Alvo QA ocupado'
    saved = None
    if args.real_keys:
        saved = backup_keys(evidence)
        log('backup-chaves-reais', existiam={k: bool(v) for k, v in saved.items()})
        # Garante o gatilho da migração (id antigo com avisos desligados); o original já está salvo.
        assert run_reg('add', 'HKCU\\' + old_notify, '/v', 'Enabled', '/t', 'REG_DWORD', '/d', '0', '/f') == 0
        run_reg('delete', 'HKCU\\' + new_notify, '/f')

    automation = client.GetModule('UIAutomationCore.dll')
    uia = client.CreateObject(automation.CUIAutomation, interface=automation.IUIAutomation)
    children = []
    active_windows = []
    frames = []
    env = {**os.environ}
    env.pop('ELECTRON_RUN_AS_NODE', None)
    if args.real_keys:
        env.update(RESENHA_TEST_PROTOCOL='1', RESENHA_TEST_IDENTITY='1')
    temp = Path(env['TEMP']).resolve()
    install_caption, remove_caption = 'Instalar o Resenha', 'Desinstalar o Resenha'

    def find(title):
        hwnd = find_window(None, title)
        if not hwnd:
            return None
        path = process_path(hwnd)
        if path and path.name == 'Resenha-SetupUI.exe' and path.is_relative_to(temp):
            return hwnd
        return None

    def launch(exe, title, *extra):
        proc = subprocess.Popen([str(exe), *extra], cwd=temp, env=env)
        children.append(proc)
        def window_or_exit():
            if exe == setup and proc.poll() is not None:
                raise AssertionError(f'Setup fechou com {proc.returncode}')
            hwnd = find(title)
            return hwnd if hwnd and get(hwnd, 'Choice') else None
        hwnd = wait(title, window_or_exit)
        active_windows.append(hwnd)
        return proc, hwnd

    def get(hwnd, id):
        root = uia.ElementFromHandle(hwnd)
        condition = uia.CreatePropertyCondition(automation.UIA_AutomationIdPropertyId, id)
        return root.FindFirst(automation.TreeScope_Descendants, condition)

    def pat(hwnd, id, type_):
        element = get(hwnd, id)
        assert element, id
        return element.GetCurrentPattern(getattr(automation, f'UIA_{type_}PatternId')).QueryInterface(getattr(automation, 'IUIAutomation'+type_+'Pattern'))

    def toggle(hwnd, id):
        pat(hwnd,id,'Toggle').Toggle()
        time.sleep(.12)

    def key(hwnd, vk):
        set_foreground(hwnd)
        assert wait('janela QA em primeiro plano', lambda: foreground() == hwnd, 3)
        key_event(vk, 0, 0, 0)
        key_event(vk, 0, 2, 0)
        time.sleep(.15)

    def snap(hwnd, id):
        image = crop(hwnd)
        if len(image.getcolors(32) or []) == 1:
            set_foreground(hwnd)
            assert wait('janela QA em primeiro plano para captura', lambda: foreground() == hwnd, 3)
            box = w.RECT()
            assert rect(hwnd, c.byref(box))
            image = ImageGrab.grab(bbox=(box.left, box.top, box.right, box.bottom), all_screens=True)
        assert len(image.getcolors(32) or []) != 1, 'captura vazia'
        image.save(evidence / (id + '.png'))
        log('janela', cena=id, tamanho=image.size, dpi=get_dpi(hwnd))
        frames.append(image)

    def begin(hwnd):
        get(hwnd, 'Primary').SetFocus()
        key(hwnd,0x0D)

    def finish_app():
        pages = wait('CDP do app abriu sozinho', lambda: cdp(args.port), 40)
        assert any(p['url'].endswith(('launcher.html', 'index.html')) for p in pages)
        log('abertura-automatica', titulos=[p['title'] for p in pages])
        if args.real_keys:
            command = wait('app gravou a chave resenha://', lambda: read_default(protocol + r'\shell\open\command'), 30)
            assert str(install / 'Resenha.exe').lower() in command.lower(), command
            wait('migração do id antigo', lambda: reg_exists(new_notify) and not reg_exists(old_notify), 30)
            for link in [menu] + ([shortcut] if shortcut.exists() else []):
                seen = []
                def aumid_ok():
                    seen[:] = [link_aumid(link)]
                    return seen[0] == 'br.com.resenha.app'
                try:
                    wait('AUMID do atalho', aumid_ok, 20)
                except TimeoutError:
                    log('aumid-atalho-errado', atalho=str(link), aumid=seen[0] if seen else None)
                    raise AssertionError(f'Atalho sem AUMID br.com.resenha.app: {link} -> {seen}')
                log('aumid-atalho', atalho=str(link), aumid=seen[0])
            log('chave-gravada-pelo-app', chave='HKCU\\' + protocol, comando=command, aviso_novo=True, aviso_antigo_migrado=True)
        close_app()

    def close_app():
        # Fechar só a árvore que tem o executável E o perfil do teste.
        cmd = "@(Get-CimInstance Win32_Process -Filter \"Name='Resenha.exe'\" | Select-Object ProcessId,ExecutablePath,CommandLine) | ConvertTo-Json -Compress"
        raw = subprocess.check_output(['powershell.exe','-NoProfile','-Command',cmd], encoding='utf-8').strip()
        result = json.loads(raw) if raw else []
        for proc in result if isinstance(result, list) else [result]:
            if (proc.get('ExecutablePath') or '').lower() == str(install / 'Resenha.exe').lower() and ('--profile=' + profile) in (proc.get('CommandLine') or ''):
                subprocess.run(['taskkill.exe','/PID',str(proc['ProcessId']),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        wait('porta CDP liberada', lambda: cdp(args.port) is None)

    def install_pass(id, desktop, enter=True):
        proc, hwnd = launch(setup, install_caption)
        check = pat(hwnd, 'Choice', 'Toggle')
        current = bool(check.CurrentToggleState)
        assert current != desktop or id == 'instalacao', (current, desktop)
        if current != desktop:
            toggle(hwnd, 'Choice')
        assert bool(check.CurrentToggleState) == desktop
        snap(hwnd,id)
        t0 = time.monotonic()
        if enter:
            begin(hwnd)
        else:
            pat(hwnd,'Primary','Invoke').Invoke()
        progress = []
        workspace = process_path(hwnd).parent
        while proc.poll() is None and time.monotonic() - t0 < 65:
            if len(progress) < 16:
                try:
                    value = int((workspace/'progress.txt').read_text(encoding='ascii'))
                    if not progress or value > progress[-1]:
                        progress.append(value)
                        snap(hwnd,f'{id}-progresso-{value:02}')
                except (OSError, ValueError, AssertionError):
                    pass
            time.sleep(.045)
        assert proc.wait(timeout=2) == 0
        assert progress and max(progress) > 0, progress
        log('instalacao-confirmada', cena=id, segundos=round(time.monotonic()-t0,3), progresso=progress, desktop=shortcut.exists())
        assert shortcut.exists() == desktop and menu.is_file()
        finish_app()

    try:
        proc, hwnd = launch(setup, install_caption)
        assert pat(hwnd,'Choice','Toggle').CurrentToggleState == 0
        snap(hwnd,'01-instalar')
        get(hwnd, 'Choice').SetFocus()
        key(hwnd, 0x09)  # Tab até Opções
        assert uia.GetFocusedElement().CurrentAutomationId == 'Options'
        key(hwnd, 0x20)
        folder = get(hwnd, 'Folder').CurrentName
        assert folder.endswith(name), f'Este Setup não é --qa-isolate: instalaria em {folder!r}, e o roteiro exige ...\\{name}. Gere o Setup com --qa-isolate --qa-profile {profile}.'
        snap(hwnd,'02-opcoes')
        key(hwnd, 0x1B)
        assert proc.wait(timeout=5) == 1
        assert not any(p.exists() for p in paths) and not any(map(reg_exists, keys))
        log('teclado', tab='Opções', escape='cancelou sem efeitos')
        if args.probe:
            return

        install_pass('instalacao', True)
        log('payload-identico-zip', arquivos=verify_zip(args.zip, install))
        before = [p.read_bytes() for p in (menu, shortcut)]
        for link in (menu, shortcut):
            with locked(link):
                _, hwnd = launch(uninstaller, remove_caption)
                begin(hwnd)
                wait('erro de atalho reversível', lambda: get(hwnd,'Heading').CurrentName == 'Não deu para desinstalar')
                snap(hwnd,'bloqueio-' + ('menu' if link == menu else 'desktop'))
                key(hwnd, 0x1B)
                wait('janela fechada', lambda: not find(remove_caption))
                assert [p.read_bytes() for p in (menu, shortcut)] == before and reg_exists(uninstall_key)
        log('atalhos-reversiveis', bloqueios=2)
        install_pass('reinstalacao', False)
        log('reinstalacao-identica-zip', arquivos=verify_zip(args.zip, install))
        data.mkdir(exist_ok=True)
        home_data.mkdir(exist_ok=True)
        (data/'qa.txt').write_text('qa')
        (home_data/'qa.txt').write_text('qa')
        if args.real_keys:
            # Chave escrita pelo próprio app (sem semear). Recoloca o id antigo para provar que o desinstalador apaga os dois.
            assert str(install / 'Resenha.exe').lower() in (read_default(protocol + r'\shell\open\command') or '').lower()
            assert run_reg('add', 'HKCU\\' + old_notify, '/v', 'Enabled', '/t', 'REG_DWORD', '/d', '0', '/f') == 0
            assert reg_exists(new_notify) and reg_exists(old_notify)
        else:
            with reg.CreateKey(reg.HKEY_CURRENT_USER, protocol+r'\shell\open\command') as key_handle:
                reg.SetValueEx(key_handle, '', 0, reg.REG_SZ, f'"{install / "Resenha.exe"}" "%1"')
            with reg.OpenKey(reg.HKEY_CURRENT_USER, protocol, 0, reg.KEY_SET_VALUE) as key_handle:
                reg.SetValueEx(key_handle, 'URL Protocol', 0, reg.REG_SZ, '')
        _, hwnd = launch(uninstaller, remove_caption)
        assert pat(hwnd,'Choice','Toggle').CurrentToggleState == 0
        snap(hwnd,'03-desinstalar')
        toggle(hwnd, 'Choice')
        snap(hwnd,'04-desinstalar-apagar-dados')
        begin(hwnd)
        wait('desinstalação terminou', lambda: get(hwnd, 'Heading').CurrentName == 'Resenha desinstalado')
        snap(hwnd,'05-desinstalado')
        key(hwnd,0x1B)
        assert not any(p.exists() for p in paths) and not any(map(reg_exists, keys))
        if args.real_keys:
            assert not any(reg_exists(k) for k in REAL_KEYS), 'o desinstalador deixou chave real'
            log('chaves-reais-removidas', protocolo=False, aviso_novo=False, aviso_antigo=False)
        log('limpeza-total', protocolo_removido=True, atalhos=False, dados=False)
        max_size = (max(f.width for f in frames), max(f.height for f in frames))
        story = []
        for frame in frames:
            canvas = Image.new('RGB', max_size, '#141318')
            canvas.paste(frame, ((max_size[0]-frame.width)//2,(max_size[1]-frame.height)//2))
            story.append(canvas)
        story[0].save(evidence/'ciclo.gif', save_all=True, append_images=story[1:], duration=650, loop=0)
    finally:
        for hwnd in active_windows:
            owned = process_path(hwnd)
            if owned and owned.name == 'Resenha-SetupUI.exe' and owned.is_relative_to(temp):
                u.PostMessageW(hwnd, 0x10, 0, 0)
        for proc in children:
            if proc.poll() is None:
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
        close_app()
        if uninstaller.exists() and reg_exists(uninstall_key):
            subprocess.run([str(uninstaller),'/S'], timeout=35, cwd=temp)
            wait('desinstalação de contingência', lambda: not uninstaller.exists(), 30)
        for p in [data, home_data]:
            if p.exists():
                shutil.rmtree(p)
        if saved is not None:
            restore_keys(saved)
            log('chaves-reais-restauradas', existiam={k: bool(v) for k, v in saved.items()})
        assert fingerprint() == protected, 'atalho preexistente mudou'
        log('atalho-do-usuario-inalterado', presente=protected is not None)

if __name__ == '__main__':
    main()
