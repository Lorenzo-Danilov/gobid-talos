export const WINDOWS_POPUP_SOURCE = String.raw`using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Media;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Windows.Automation;

namespace TalosNotifica
{
    public class Riquadro : Form
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
        readonly long finestra;
        readonly string scheda;
        void Vai()
        {
            IntPtr h = new IntPtr(finestra);
            if (finestra == 0 || !IsWindow(h)) return;
            if (!string.IsNullOrEmpty(scheda) && scheda.Length >= 3)
            {
                try
                {
                    AutomationElement root = AutomationElement.FromHandle(h);
                    AutomationElementCollection schede = root.FindAll(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem));
                    foreach (AutomationElement t in schede)
                    {
                        string n = t.Current.Name ?? "";
                        if (n == scheda || n.EndsWith(" " + scheda))
                        {
                            object pat;
                            if (t.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) ((SelectionItemPattern)pat).Select();
                            break;
                        }
                    }
                }
                catch { }
            }
            if (IsIconic(h)) ShowWindow(h, 9);
            SetForegroundWindow(h);
            if (GetForegroundWindow() != h)
            {
                keybd_event(0x12, 0, 0, UIntPtr.Zero);
                keybd_event(0x12, 0, 2, UIntPtr.Zero);
                SetForegroundWindow(h);
            }
        }
        const int WS_EX_TOPMOST = 0x8, WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000;
        const int WM_MOUSEACTIVATE = 0x21, MA_NOACTIVATE = 3;
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                return cp;
            }
        }
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_MOUSEACTIVATE) { m.Result = (IntPtr)MA_NOACTIVATE; return; }
            base.WndProc(ref m);
        }
        static int[] To = { 19, 20, 18 }, G0 = { 216, 255, 47 }, Q0 = { 216, 255, 47 }, Jf = { 211, 230, 93 },
            V0 = { 198, 224, 44 }, H0 = { 233, 243, 166 }, K0 = { 248, 251, 226 }, Y0 = { 185, 210, 58 },
            J0 = { 238, 247, 180 }, X0 = { 228, 239, 148 };
        static Color cBanda = Color.FromArgb(19, 20, 18), cTitolo = Color.FromArgb(216, 255, 47),
            cTesto = Color.FromArgb(233, 236, 226), cTenue = Color.FromArgb(150, 158, 140), cBordo = Color.FromArgb(19, 20, 18);
        static int[] Rgb(Color c) { return new[] { (int)c.R, (int)c.G, (int)c.B }; }
        static int[] Scala(int[] a, double k) { return new[] { (int)(a[0] * k), (int)(a[1] * k), (int)(a[2] * k) }; }
        static readonly int[] Bianco = { 255, 255, 255 };
        public static void ApplicaTema(string spec)
        {
            if (string.IsNullOrEmpty(spec)) return;
            foreach (string parte in spec.Split(';'))
            {
                int i = parte.IndexOf('=');
                if (i <= 0) continue;
                string k = parte.Substring(0, i).Trim(), v = parte.Substring(i + 1).Trim();
                if (v == "keep" || v.Length == 0) continue;
                Color c;
                try { c = ColorTranslator.FromHtml(v); } catch { continue; }
                switch (k)
                {
                    case "scena":
                        int[] b = Rgb(c);
                        G0 = b; Q0 = b;
                        Jf = Mix(b, new[] { 200, 200, 200 }, 0.25); V0 = Scala(b, 0.9);
                        H0 = Mix(b, Bianco, 0.55); K0 = Mix(b, Bianco, 0.85); Y0 = Scala(b, 0.83);
                        J0 = Mix(b, Bianco, 0.6); X0 = Mix(b, Bianco, 0.45);
                        break;
                    case "inchiostro": To = Rgb(c); break;
                    case "banda": cBanda = c; break;
                    case "titolo": cTitolo = c; break;
                    case "testo": cTesto = c; break;
                    case "tenue": cTenue = c; break;
                    case "bordo": cBordo = c; break;
                }
            }
        }
        static readonly string[][] Lupo = {
            new[] { "..........#.#.", "..........###.", ".........####.", "#........###o#", "##.......####.", ".#########....", "..########....", "..#.#...#.#...", "..#.#...#.#..." },
            new[] { "..........#.#.", "..........###.", ".........####.", "#........###o#", "##.......####.", ".#########....", "..########....", ".#...#.#...#..", ".#...#.#...#.." } };
        static readonly string[][] Robot = {
            new[] { "..o..", "..#..", "#####", "#o#o#", "#####", ".###.", ".#.#." },
            new[] { "..o..", "..#..", "#####", "#o#o#", "#####", ".###.", "#...#" } };
        static readonly string[][] Uccello = {
            new[] { "....##......", ".....##.....", "......##.##.", "##..######o#", ".#########..", "..#######..." },
            new[] { "............", "............", ".........##.", "##..######o#", ".#########..", "..#######...", "....###.....", ".....##....." } };
        static readonly string[] Scintilla = { ".#.", "###", ".#." };
        static readonly string[] Nuvola = { ".....gggg.......", "...gggggggg.gg..", ".gggggggggggggg.", "gggggggggggggggg", ".mmmmmmmmmmmmmm." };
        static readonly int[] Ciuffi = { 11, 37, 58, 83, 109, 131, 157, 181 };
        static readonly string[][] Lettere = {
            new[] { " \u2584  ", "\u2580\u2588\u2580\u2580", " \u2588  ", " \u2580\u2580\u2580" },
            new[] { "    ", "\u2580\u2580\u2580\u2588", "\u2588\u2580\u2580\u2588", "\u2580\u2580\u2580\u2580" },
            new[] { "\u2584 ", "\u2588 ", "\u2588 ", "\u2580\u2580" },
            new[] { "    ", "\u2588\u2580\u2580\u2588", "\u2588  \u2588", "\u2580\u2580\u2580\u2580" },
            new[] { "    ", "\u2588\u2580\u2580\u2580", "\u2580\u2580\u2580\u2588", "\u2580\u2580\u2580\u2580" } };
        const int Colonne = 100, Righe = 24, PassoMs = 180;
        readonly bool[,] logo;
        readonly int logoX, logoY, logoW;
        readonly int cella, alto, banda;
        readonly string titolo, sotto, corpo, ora, wav;
        readonly Font fTitolo, fTesto, fPiccolo, fMarchio;
        readonly Bitmap scena = new Bitmap(Colonne, Righe);
        readonly Timer timer = new Timer();
        DateTime avvio = DateTime.Now;
        bool primoFotogramma = true;
        DateTime ultimo = DateTime.Now;
        double attivoMs = 0, passoMs = 0;
        readonly double durataMs;
        int fotogramma = 12;
        static string modoEntrata = "destra", modoUscita = "destra";
        static string Valido(string v) { return v == "destra" || v == "basso" || v == "dissolvenza" || v == "nessuna" ? v : "destra"; }
        public static void Animazioni(string entrata, string uscita) { modoEntrata = Valido(entrata); modoUscita = Valido(uscita); }
        const double EntraMs = 380;
        double EsceMs { get { return modoUscita == "nessuna" ? 0 : modoUscita == "dissolvenza" ? 400 : 320; } }
        int baseX, baseY, corsa, corsaY;
        bool uscita = false;
        readonly string traccia = Environment.GetEnvironmentVariable("TALOS_NOTIFICA_TRACCIA");
        static int[] Mix(int[] a, int[] b, double t)
        {
            t = Math.Max(0, Math.Min(1, t));
            return new[] { (int)Math.Round(a[0] + (b[0] - a[0]) * t), (int)Math.Round(a[1] + (b[1] - a[1]) * t), (int)Math.Round(a[2] + (b[2] - a[2]) * t) };
        }
        static int Sa(double r, int p) { return (((int)Math.Floor(r)) % p + p) % p; }
        static double Vo(double r, double p) { return ((Math.Sin(r * 12.9898 + p * 78.233) * 43758.5453) % 1 + 1) % 1; }
        static int Nw(int r) { return (int)Math.Round(4.6 + 1.8 * Math.Sin(r / 13.0) + 1.1 * Math.Sin(r / 5.3 + 1)); }
        static int Ff(int r) { return (int)Math.Round(2.2 + 0.8 * Math.Sin(r / 9.0 + 2) + 0.5 * Math.Sin(r / 3.7)); }
        static int[] Cielo(int c, int r, int h)
        {
            int b = h - 1;
            if (r >= b) return To;
            if (r >= b - Ff(c)) return Y0;
            int f = Nw(c), v = b - f;
            if (r >= v) return (f >= 7 && r < v + 1) ? K0 : H0;
            double t = h <= 1 ? 0 : (double)r / (h - 1);
            return t < 0.6 ? Mix(Q0, Jf, t / 0.6) : Mix(Jf, V0, (t - 0.6) / 0.4);
        }
        public Riquadro(string evento, string cartella, string sessione, string testo, int secondi, string fileWav, int posto, long hwnd, string nomeScheda)
        {
            finestra = hwnd;
            scheda = nomeScheda ?? "";
            titolo = string.IsNullOrEmpty(evento) ? "Notifica di Talos" : evento;
            sotto = string.Join("  \u00B7  ", Aiuto.Pieni(new[] { cartella, sessione, DateTime.Now.ToString("HH:mm") }));
            corpo = testo ?? "";
            ora = DateTime.Now.ToString("HH:mm");
            wav = fileWav;
            durataMs = Math.Max(1, secondi) * 1000.0;
            string[] righeTesto = new string[4];
            for (int i = 0; i < 4; i++)
            {
                string s = "";
                for (int k = 0; k < Lettere.Length; k++) s += (k > 0 ? " " : "") + Lettere[k][i];
                righeTesto[i] = s;
            }
            logoW = righeTesto[0].Length;
            logo = new bool[8, logoW];
            for (int i = 0; i < 4; i++)
                for (int c = 0; c < logoW; c++)
                {
                    char ch = righeTesto[i][c];
                    if (ch == '\u2580' || ch == '\u2588') logo[i * 2, c] = true;
                    if (ch == '\u2584' || ch == '\u2588') logo[i * 2 + 1, c] = true;
                }
            logoX = (Colonne - logoW) / 2;
            logoY = 3;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            DoubleBuffered = true;
            BackColor = cBanda;
            Cursor = Cursors.Hand;
            float scala;
            using (Graphics g = CreateGraphics()) scala = g.DpiX / 96f;
            cella = Math.Max(2, (int)Math.Round(3 * scala));
            string mono = "Consolas";
            foreach (FontFamily ff in FontFamily.Families) if (ff.Name == "Cascadia Mono") { mono = ff.Name; break; }
            fTitolo = new Font(mono, 9.5f, FontStyle.Bold);
            fTesto = new Font(mono, 8.5f);
            fPiccolo = new Font(mono, 7.5f);
            fMarchio = new Font(mono, 6f, FontStyle.Bold);
            alto = TextRenderer.MeasureText("Ag", fTesto).Height;
            int larghezza = Colonne * cella;
            int interno = larghezza - (int)(24 * scala);
            int hCorpo = 0;
            if (corpo.Length > 0)
                hCorpo = Math.Min(alto * 2, TextRenderer.MeasureText(corpo, fTesto, new Size(interno, 0), TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix).Height);
            int hTitolo = TextRenderer.MeasureText("Ag", fTitolo).Height;
            int hSotto = TextRenderer.MeasureText("Ag", fPiccolo).Height;
            banda = (int)(9 * scala) + hTitolo + hSotto + (hCorpo > 0 ? (int)(5 * scala) + hCorpo : 0) + (int)(10 * scala);
            Size = new Size(larghezza, Righe * cella + banda);
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int marg = (int)(14 * scala);
            int y = area.Bottom - Height - marg - (posto % 4) * (Height + (int)(8 * scala));
            baseX = area.Right - Width - marg;
            baseY = Math.Max(area.Top, y);
            corsa = Width + marg;
            corsaY = Math.Max(Height, Screen.PrimaryScreen.Bounds.Bottom - baseY);
            Location = new Point(baseX + (modoEntrata == "destra" ? corsa : 0), baseY + (modoEntrata == "basso" ? corsaY : 0));
            Opacity = modoEntrata == "nessuna" ? 1 : 0;
            Click += delegate
            {
                if (uscita) return;
                uscita = true;
                Vai();
                attivoMs = Math.Max(attivoMs, durataMs - EsceMs);
            };
            timer.Interval = 15;
            timer.Tick += Avanza;
            Shown += delegate
            {
                ultimo = DateTime.Now;
                timer.Start();
                if (Environment.GetEnvironmentVariable("TALOS_NOTIFICA_MUTO") == null)
                {
                    try { if (!string.IsNullOrEmpty(wav) && System.IO.File.Exists(wav)) new SoundPlayer(wav).Play(); } catch { }
                }
            };
            DisegnaScena();
        }
        void Avanza(object s, EventArgs e)
        {
            DateTime adesso = DateTime.Now;
            if (primoFotogramma) { primoFotogramma = false; avvio = adesso; ultimo = adesso; }
            double dt = (adesso - ultimo).TotalMilliseconds;
            ultimo = adesso;
            bool sopra = !uscita && Bounds.Contains(Cursor.Position);
            if (!sopra) attivoMs += dt;
            double vita = (adesso - avvio).TotalMilliseconds;
            double resto = durataMs - attivoMs;
            if (resto <= 0) { timer.Stop(); Close(); return; }
            double a = modoEntrata == "nessuna" ? 1.0 : Math.Min(1.0, vita / EntraMs);
            double dentro = 1 - Math.Pow(1 - a, 3);
            double esce = EsceMs;
            double u = resto < esce ? 1 - resto / esce : 0;
            double fuori = u * u * u;
            double mx = (modoEntrata == "destra" ? 1 - dentro : 0) + (modoUscita == "destra" ? fuori : 0);
            double my = (modoEntrata == "basso" ? 1 - dentro : 0) + (modoUscita == "basso" ? fuori : 0);
            int nx = baseX + (int)Math.Round(corsa * Math.Min(1.0, mx));
            int ny = baseY + (int)Math.Round(corsaY * Math.Min(1.0, my));
            if (Left != nx || Top != ny) Location = new Point(nx, ny);
            double ad = Math.Min(1.0, vita / 450.0);
            double opIn = modoEntrata == "dissolvenza" ? ad * ad * (3 - 2 * ad) : Math.Min(1.0, a * 1.6);
            double opOut = modoUscita == "dissolvenza" ? 1 - u * u : 1 - u;
            double op = Math.Max(0.0, Math.Min(opIn, opOut));
            if (Math.Abs(Opacity - op) > 0.01) Opacity = op;
            if (traccia != null) { try { System.IO.File.AppendAllText(traccia, string.Format("{0:0} {1} {2:0.00} {3}\r\n", vita, Left - baseX, Opacity, Top - baseY)); } catch { } }
            passoMs += dt;
            if (passoMs >= PassoMs) { passoMs -= PassoMs; fotogramma++; DisegnaScena(); }
            Invalidate();
        }
        bool InLogo(int c, int r) { return c >= logoX - 2 && c <= logoX + logoW + 1 && r >= logoY - 1 && r <= logoY + 12; }
        void Metti(string[] sprite, int x, int y, double alfa, bool maschera)
        {
            for (int r = 0; r < sprite.Length; r++)
                for (int c = 0; c < sprite[r].Length; c++)
                {
                    char ch = sprite[r][c];
                    int px = x + c, py = y + r;
                    if (ch == '.' || px < 0 || px >= Colonne || py < 0 || py >= Righe) continue;
                    if (maschera && InLogo(px, py)) continue;
                    int[] col = ch == 'o' ? G0 : ch == 'g' ? J0 : ch == 'm' ? X0 : To;
                    if (alfa < 1) { Color b = scena.GetPixel(px, py); col = Mix(new[] { (int)b.R, (int)b.G, (int)b.B }, col, alfa); }
                    scena.SetPixel(px, py, Color.FromArgb(col[0], col[1], col[2]));
                }
        }
        void DisegnaScena()
        {
            int p = fotogramma;
            for (int r = 0; r < Righe; r++)
                for (int c = 0; c < Colonne; c++) { int[] k = Cielo(c, r, Righe); scena.SetPixel(c, r, Color.FromArgb(k[0], k[1], k[2])); }
            int v = Righe - 14;
            int nS = Math.Max(1, (int)Math.Round(Colonne * v / 1400.0));
            for (int L = 0; L < nS; L++)
            {
                double a = 0.08 + 0.42 * (0.5 - 0.5 * Math.Cos((p + Vo(L, 5) * 64) / 64 * Math.PI * 2));
                Metti(Scintilla, (int)Math.Floor(Vo(L, 1) * (Colonne - 3)), (int)Math.Floor(Vo(L, 2) * Math.Max(1, v - 3)), a, true);
            }
            int nN = Math.Max(1, Colonne / 70);
            for (int L = 0; L < nN; L++)
            {
                int j = Colonne + 16;
                Metti(Nuvola, Sa(Vo(L, 3) * j + p / 5.0, j) - 16, (int)Math.Floor(Vo(L, 4) * Math.Max(1, v - 5)), 1, true);
            }
            string[] u = Uccello[(p / 2) % 2];
            Metti(u, Sa(p * 0.7, Colonne + 24) - 12, (int)Math.Floor(v * 0.22) + (p / 6) % 2, 1, true);
            int S = Righe - 1;
            foreach (int n in Ciuffi) if (n + 2 < Colonne) Metti(Scintilla, n, S - Ff(n + 1) - 3 + 1, 1, false);
            int hh = Colonne + 14 + 6 + 5;
            int lupo = Sa(p, hh) - 14, robot = lupo - 6 - 5, posa = Sa(p / 3.0, 2);
            Metti(Robot[posa], robot, S - Robot[posa].Length, 1, false);
            Metti(Lupo[posa], lupo, S - Lupo[posa].Length, 1, false);
            Color scuro = Color.FromArgb(To[0], To[1], To[2]);
            for (int r = 0; r < 8; r++) for (int c = 0; c < logoW; c++) if (logo[r, c]) scena.SetPixel(logoX + c, logoY + r, scuro);
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(scena, new Rectangle(0, 0, Colonne * cella, Righe * cella));
            g.PixelOffsetMode = PixelOffsetMode.Default;
            Color scuro = Color.FromArgb(To[0], To[1], To[2]);
            Color lime = cTitolo, chiaro = cTesto, tenue = cTenue;
            TextFormatFlags riga = TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis;
            Rectangle rm = new Rectangle(0, (logoY + 9) * cella, Colonne * cella, 3 * cella);
            TextRenderer.DrawText(g, "G O B I D G R O U P   T A L O S", fMarchio, rm, scuro, riga | TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            int m = Width / 25;
            int y = Righe * cella + Height / 30 + 2;
            int w = Width - 2 * m;
            int hT = TextRenderer.MeasureText("Ag", fTitolo).Height;
            TextRenderer.DrawText(g, "\u25C6 " + titolo, fTitolo, new Rectangle(m, y, w, hT), lime, riga);
            y += hT;
            int hS = TextRenderer.MeasureText("Ag", fPiccolo).Height;
            TextRenderer.DrawText(g, sotto, fPiccolo, new Rectangle(m, y, w, hS), tenue, riga);
            y += hS;
            if (corpo.Length > 0)
            {
                y += Height / 40;
                TextRenderer.DrawText(g, corpo, fTesto, new Rectangle(m, y, w, Height - y - Height / 25), chiaro,
                    TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.TextBoxControl);
            }
            double resto = Math.Max(0, 1 - attivoMs / durataMs);
            using (SolidBrush b = new SolidBrush(lime)) g.FillRectangle(b, 0, Righe * cella, (int)(Width * resto), Math.Max(2, cella / 2 + 1));
            using (Pen pen = new Pen(cBordo)) g.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
        }
        public static void Mostra(string evento, string cartella, string sessione, string testo, int secondi, string fileWav, int posto, long hwnd, string nomeScheda, string tema)
        {
            try { SetProcessDPIAware(); } catch { }
            try { ApplicaTema(tema); } catch { }
            Application.EnableVisualStyles();
            Application.Run(new Riquadro(evento, cartella, sessione, testo, secondi, fileWav, posto, hwnd, nomeScheda));
        }
    }
    static class Aiuto
    {
        public static string[] Pieni(string[] a)
        {
            return Array.FindAll(a, delegate (string s) { return !string.IsNullOrEmpty(s); });
        }
    }
}
`;
