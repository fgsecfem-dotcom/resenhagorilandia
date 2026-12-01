// Resenha: leitor do Windows. Sem DLL injetada, hook de teclado ou acesso à memória do jogo.
// Gerado no build por tools/build-island-helper.js (Roslyn determinístico; SHA em overlay/foreground.sha256). O executável GUI usa apenas os pipes herdados.
using System;
using System.Reflection;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[assembly: AssemblyTitle("Resenha - leitor de janela em foco")]
[assembly: AssemblyProduct("Resenha")]
[assembly: AssemblyCompany("Resenha")]
[assembly: AssemblyDescription("Informa ao Resenha qual janela esta em primeiro plano. Nao injeta codigo, nao le a memoria de outros programas.")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

static class Foreground {
    const uint Focus = 3, Location = 0x800B, Command = 0x8001, Timer = 0x113;
    static readonly ConcurrentQueue<string> Inbox = new ConcurrentQueue<string>();
    static readonly EventProc Callback = OnEvent; // o delegate precisa viver enquanto o Windows usa o ponteiro
    static StreamWriter output;
    static IntPtr current, locationHook;
    static uint thread;
    static int key;
    static long keyUntil;
    static string last;

    [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct Monitor { public int Size; public Rect Bounds, Work; public uint Flags; }
    [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr Hwnd; public uint Id; public UIntPtr W; public IntPtr L; public uint Time; public int X, Y; public uint Private; }
    delegate void EventProc(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint tid, uint time);
    delegate bool EnumProc(IntPtr hwnd, IntPtr param);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr dll, EventProc fn, uint pid, uint tid, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref Monitor info);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc fn, IntPtr param);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int capacity);
    [DllImport("user32.dll")] static extern int GetMessage(out Msg msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Msg msg);
    [DllImport("user32.dll")] static extern bool PeekMessage(out Msg msg, IntPtr hwnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint tid, uint msg, UIntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr hwnd, UIntPtr id, uint ms, IntPtr fn);
    [DllImport("user32.dll")] static extern bool KillTimer(IntPtr hwnd, UIntPtr id);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref uint size);
    static UIntPtr rectTimer, keyTimer, verifyTimer, beatTimer;
    static int verifyLeft;

    static void Write(string s) { output.WriteLine(s); }
    static string Image(uint pid) {
        var p = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (p == IntPtr.Zero) return "";
        try { var b = new StringBuilder(2048); uint n = (uint)b.Capacity; return QueryFullProcessImageName(p, 0, b, ref n) ? b.ToString() : ""; }
        finally { CloseHandle(p); }
    }
    static void Snapshot(IntPtr hwnd, bool force) {
        uint pid; GetWindowThreadProcessId(hwnd, out pid);
        if (hwnd != current) {
            if (locationHook != IntPtr.Zero) UnhookWinEvent(locationHook);
            current = hwnd;
            locationHook = pid == 0 ? IntPtr.Zero : SetWinEventHook(Location, Location, IntPtr.Zero, Callback, pid, 0, 0);
        }
        Rect r; var value = "fg|";
        if (hwnd != IntPtr.Zero && GetWindowRect(hwnd, out r)) {
            var m = new Monitor { Size = Marshal.SizeOf(typeof(Monitor)) };
            bool full = GetMonitorInfo(MonitorFromWindow(hwnd, 2), ref m) && (GetWindowLong(hwnd, -16) & 0x00C00000) == 0
                && r.L <= m.Bounds.L && r.T <= m.Bounds.T && r.R >= m.Bounds.R && r.B >= m.Bounds.B;
            value = String.Join("|", "fg", pid, full ? 1 : 0, r.L, r.T, r.R, r.B, Image(pid));
        }
        if (force || value != last) { last = value; Write(value); }
    }
    static void OnEvent(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint tid, uint time) {
        if (ev == Focus) {
            Snapshot(hwnd, false);
            // O Windows às vezes anuncia janelas passageiras e não avisa quando o foco volta: confere de novo.
            verifyLeft = 2; if (verifyTimer != UIntPtr.Zero) KillTimer(IntPtr.Zero, verifyTimer);
            verifyTimer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 150, IntPtr.Zero);
        }
        else if (hwnd == current && obj == 0 && child == 0 && rectTimer == UIntPtr.Zero)
            rectTimer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 80, IntPtr.Zero);
    }
    static void PollKey() {
        if ((GetAsyncKeyState(key) & 0x8000) != 0 && DateTime.UtcNow.Ticks < keyUntil) return;
        if (keyTimer != UIntPtr.Zero) KillTimer(IntPtr.Zero, keyTimer);
        keyTimer = UIntPtr.Zero; Write("up");
    }
    static string Programs() {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase); var list = new StringBuilder("procs|");
        EnumWindows((hwnd, unused) => {
            if (!IsWindowVisible(hwnd)) return true;
            var text = new StringBuilder(256); if (GetWindowText(hwnd, text, text.Capacity) == 0) return true;
            uint pid; GetWindowThreadProcessId(hwnd, out pid); var exe = Image(pid);
            if (exe.Length != 0 && seen.Add(exe)) list.Append(Path.GetFileName(exe)).Append('\u0001').Append(exe).Append('\u0001')
                .Append(Regex.Replace(text.ToString(), @"[\p{C}|]", " ")).Append('\u0002');
            return true;
        }, IntPtr.Zero);
        return list.ToString();
    }
    static void Read() {
        try {
            using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8, false)) {
                string line; while ((line = input.ReadLine()) != null) {
                    Inbox.Enqueue(line); PostThreadMessage(thread, Command, UIntPtr.Zero, IntPtr.Zero);
                }
            }
        } catch (IOException) { }
        Inbox.Enqueue(""); PostThreadMessage(thread, Command, UIntPtr.Zero, IntPtr.Zero);
    }
    static bool RunCommand(string text) {
        if (text == "") return false;
        if (text == "ping") Write("pong");
        else if (text == "fg") Snapshot(GetForegroundWindow(), true);
        else if (text == "procs") Write(Programs());
        else if (text == "cancel-key") {
            if (keyTimer != UIntPtr.Zero) KillTimer(IntPtr.Zero, keyTimer);
            keyTimer = UIntPtr.Zero;
        }
        else if (text.StartsWith("w ", StringComparison.Ordinal) && Int32.TryParse(text.Substring(2), out key) && key >= 1 && key <= 255) {
            if (keyTimer != UIntPtr.Zero) KillTimer(IntPtr.Zero, keyTimer);
            keyUntil = DateTime.UtcNow.AddSeconds(30).Ticks;
            keyTimer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 20, IntPtr.Zero);
            PollKey();
        }
        return true;
    }
    static int Main() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        thread = GetCurrentThreadId(); Msg msg; PeekMessage(out msg, IntPtr.Zero, 0, 0, 0);
        var hook = SetWinEventHook(Focus, Focus, IntPtr.Zero, Callback, 0, 0, 0); // WINEVENT_OUTOFCONTEXT
        if (hook == IntPtr.Zero) return 2;
        // Rede de segurança: o Windows pode trocar o foco sem avisar (visto com janelas em tela cheia). Confere a cada 2 s.
        beatTimer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 2000, IntPtr.Zero);
        new Thread(Read) { IsBackground = true }.Start();
        try {
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
                if (msg.Id == Command) { string item; while (Inbox.TryDequeue(out item)) if (!RunCommand(item)) return 0; }
                else if (msg.Id == Timer && msg.W == keyTimer) PollKey();
                else if (msg.Id == Timer && msg.W == beatTimer) Snapshot(GetForegroundWindow(), false);
                else if (msg.Id == Timer && msg.W == verifyTimer) {
                    KillTimer(IntPtr.Zero, verifyTimer); verifyTimer = UIntPtr.Zero; Snapshot(GetForegroundWindow(), false);
                    if (--verifyLeft > 0) verifyTimer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 1500, IntPtr.Zero);
                }
                else if (msg.Id == Timer && msg.W == rectTimer) {
                    KillTimer(IntPtr.Zero, rectTimer); rectTimer = UIntPtr.Zero; Snapshot(GetForegroundWindow(), false);
                } else DispatchMessage(ref msg);
            }
        } catch (IOException) { }
        finally { if (locationHook != IntPtr.Zero) UnhookWinEvent(locationHook); UnhookWinEvent(hook); }
        return 0;
    }
}
