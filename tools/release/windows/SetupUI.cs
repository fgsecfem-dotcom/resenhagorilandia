// A janela não administra arquivos nem Registro: só envia a decisão ao NSIS e mostra o resultado dele.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

internal sealed class SetupUI
{
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    private readonly string workspace;
    private readonly Process engine;
    private readonly bool removing;
    private readonly Window window;
    private readonly Button primary, close;
    private readonly ToggleButton options;
    private readonly CheckBox choice;
    private readonly TextBlock heading, status, phase, percent, warning;
    private readonly Border location;
    private readonly Grid meter;
    private readonly ProgressBar bar;
    private readonly DispatcherTimer timer;
    private bool busy, finished;
    private int progress = -1;

    [STAThread]
    private static int Main(string[] args)
    {
        int pid;
        if (args.Length != 4 || !int.TryParse(args[0], out pid)) return 2;
        try
        {
            using (var engine = Process.GetProcessById(pid))
            {
                var app = new Application();
                var ui = new SetupUI(engine, args[1] == "uninstall", args[2] == "1", args[3]);
                return app.Run(ui.window);
            }
        }
        catch (Exception e) when (e is IOException || e is UnauthorizedAccessException ||
                                  e is ArgumentException || e is XamlParseException)
        {
            return 2;
        }
    }

    private SetupUI(Process engine, bool removing, bool selected, string folder)
    {
        this.engine = engine;
        this.removing = removing;
        workspace = AppDomain.CurrentDomain.BaseDirectory;
        using (Stream xaml = Assembly.GetExecutingAssembly().GetManifestResourceStream("Tela"))
            window = (Window)XamlReader.Load(xaml);
        window.FontFamily = new FontFamily(new Uri(workspace), "./#Figtree, Segoe UI");
        var logo = new BitmapImage(new Uri(Path.Combine(workspace, "Pipoquinha.png")));
        Get<Image>("Logo").Source = logo;
        window.Icon = logo;
        primary = Get<Button>("Primary");
        close = Get<Button>("CloseButton");
        options = Get<ToggleButton>("Options");
        choice = Get<CheckBox>("Choice");
        heading = Get<TextBlock>("Heading");
        status = Get<TextBlock>("Status");
        phase = Get<TextBlock>("Phase");
        percent = Get<TextBlock>("Percent");
        warning = Get<TextBlock>("Warning");
        location = Get<Border>("Location");
        meter = Get<Grid>("Meter");
        bar = Get<ProgressBar>("Bar");
        choice.IsChecked = selected;
        Get<TextBlock>("Folder").Text = folder;
        status.Text = "Call de voz, chat e transmissão de tela com sua turma. A instalação é só para você.";
        if (removing)
        {
            window.Title = heading.Text = "Desinstalar o Resenha";
            status.Text = "Suas salas e seu perfil ficam neste PC, a menos que você escolha apagar os dados.";
            Get<TextBlock>("ChoiceText").Text = "Apagar também meus dados";
            warning.Text = "Isso também apaga os dados usados pela versão portátil. Não dá para desfazer.";
            primary.Content = "_Desinstalar";
            options.Visibility = Visibility.Collapsed;
        }
        choice.Checked += (sender, e) => { if (removing) warning.Visibility = Visibility.Visible; };
        choice.Unchecked += (sender, e) => { if (removing) warning.Visibility = Visibility.Collapsed; };
        options.Click += (sender, e) => location.Visibility = options.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        close.Click += (sender, e) => window.Close();
        primary.Click += (sender, e) => { if (finished) window.Close(); else Begin(); };
        window.Closing += (sender, e) => { if (busy) e.Cancel = true; };
        window.PreviewKeyDown += (sender, e) =>
        {
            if (e.Key != Key.Escape) return;
            e.Handled = true;
            if (!busy) window.Close();
        };
        window.SourceInitialized += (sender, e) =>
        {
            IntPtr hwnd = new WindowInteropHelper(window).Handle;
            int rounded = 2, noBorderColor = unchecked((int)0xFFFFFFFE);
            DwmSetWindowAttribute(hwnd, 33, ref rounded, sizeof(int));
            DwmSetWindowAttribute(hwnd, 34, ref noBorderColor, sizeof(int));
        };
        window.Loaded += (sender, e) => primary.Focus();
        timer = new DispatcherTimer(DispatcherPriority.Background) { Interval = TimeSpan.FromMilliseconds(45) };
        timer.Tick += (sender, e) => Refresh();
        window.Closed += (sender, e) => timer.Stop();
        timer.Start();
    }

    private T Get<T>(string name) where T : FrameworkElement => (T)window.FindName(name);

    private void Begin()
    {
        if (busy) return;
        try
        {
            // A publicação por rename impede o motor de ler uma decisão incompleta.
            var token = Path.Combine(workspace, "choice.tmp");
            File.WriteAllText(token, choice.IsChecked == true ? "1" : "0");
            File.Move(token, Path.Combine(workspace, "choice.txt"));
        }
        catch (IOException) { Finish('E', "Feche esta janela e tente novamente."); return; }
        catch (UnauthorizedAccessException) { Finish('E', "Feche esta janela e tente novamente."); return; }
        busy = true;
        heading.Text = removing ? "Desinstalando o Resenha" : "Instalando o Resenha";
        SetStatus("Só um instante. Mantenha esta janela aberta.");
        foreach (UIElement element in new UIElement[] { choice, options, location, warning, primary, close })
            element.Visibility = Visibility.Collapsed;
        meter.Visibility = Visibility.Visible;
        SetProgress(0);
    }

    private void Refresh()
    {
        if (finished) return;
        if (busy)
        {
            string result = Read("result.txt");
            if (result.Length > 0) { Finish(result[0], result.Substring(1).TrimStart('\r', '\n')); return; }
            int value;
            if (int.TryParse(Read("progress.txt"), NumberStyles.None, CultureInfo.InvariantCulture, out value)
                && value > progress && value < 100) SetProgress(value);
        }
        if (engine.HasExited) Finish('E', "O instalador foi interrompido. Feche esta janela e tente novamente.");
    }

    private string Read(string file)
    {
        try
        {
            using (var stream = new FileStream(Path.Combine(workspace, file), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var reader = new StreamReader(stream)) return reader.ReadToEnd();
        }
        catch (IOException) { return ""; }
        catch (UnauthorizedAccessException) { return ""; }
    }

    private void SetProgress(int value)
    {
        progress = value;
        bar.Value = value;
        percent.Text = value.ToString(CultureInfo.InvariantCulture) + "%";
        phase.Text = value == 100 ? "Concluído" : removing
            ? (value < 20 ? "Preparando…" : value < 85 ? "Removendo arquivos…" : "Limpando o registro…")
            : (value == 0 ? "Preparando…" : value < 90 ? "Copiando arquivos…" : "Finalizando…");
    }

    private void Finish(char outcome, string message)
    {
        busy = false;
        finished = true;
        if (outcome == 'I') { SetProgress(100); window.Close(); return; }
        heading.Text = outcome == 'E'
            ? (removing ? "Não deu para desinstalar" : "Não deu para instalar")
            : (removing ? "Resenha desinstalado" : "Resenha instalado");
        SetStatus(message);
        options.Visibility = location.Visibility = choice.Visibility = warning.Visibility = Visibility.Collapsed;
        if (outcome == 'E') meter.Visibility = Visibility.Collapsed;
        else SetProgress(100);
        close.Visibility = primary.Visibility = Visibility.Visible;
        primary.Content = "_Fechar";
        primary.Focus();
        timer.Stop();
    }

    private void SetStatus(string message)
    {
        status.Text = message;
        var peer = UIElementAutomationPeer.CreatePeerForElement(status);
        if (peer != null) peer.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
    }
}
