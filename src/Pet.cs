using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace MuscleCat {
    internal sealed class Pet : Form {
        readonly string config = Path.Combine(Environment.GetFolderPath(
            Environment.SpecialFolder.LocalApplicationData),"MuscleCat-3D","settings.txt");
        readonly Motion motion = new Motion();
        readonly Timer timer = new Timer { Interval=15 };
        readonly Stopwatch clock = new Stopwatch();
        readonly ContextMenuStrip menu = new ContextMenuStrip();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly bool testing;
        readonly int[] sizes = {144,192,240,320};
        int side = 192;
        int y;
        double x;
        bool paused, dragging;
        Point offset;
        Surface surface;
        long tick;
        public int Presented { get; private set; }
        public string Track { get { return motion.Clip; } }

        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                CreateParams p = base.CreateParams;
                p.ExStyle |= 0x80000 | 0x80;  // WS_EX_LAYERED | WS_EX_TOOLWINDOW
                return p;
            }
        }

        public Pet(bool test) {
            testing = test;
            Text = "MuscleCat 3D";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            ShowInTaskbar = false;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            Home();
            if (!test) RestoreSettings();
            Fit(Area);
            Bounds = new Rectangle((int)x,y,side,side);
            surface = new Surface(side);
            menu.ShowImageMargin = true;
            menu.Opening += delegate { Populate(); };
            menu.Opened += delegate { RefreshTimer(); };
            menu.Closed += delegate { RefreshTimer(); };
            Populate();
            ContextMenuStrip = tray.ContextMenuStrip = menu;
            tray.Text = "MuscleCat 3D · 双击显示或隐藏，右键设置";
            tray.Icon = Icon;
            tray.DoubleClick += delegate { Toggle(); };
            tray.Visible = !test;
            timer.Tick += delegate { Advance(); };
            Shown += delegate { Draw(); RefreshTimer(); };
            VisibleChanged += delegate { RefreshTimer(); };
            MouseDown += delegate(object sender,MouseEventArgs e) {
                if (e.Button != MouseButtons.Left) return;
                if (e.Clicks == 2) { Choose("curl"); return; }
                offset = e.Location;
                Capture = dragging = true;
                RefreshTimer();
            };
            MouseMove += delegate {
                if (!dragging) return;
                Point pos = Cursor.Position;
                x = pos.X-offset.X;
                y = pos.Y-offset.Y;
                Fit(Screen.FromPoint(pos).WorkingArea);
                Draw();
            };
            MouseUp += delegate { Capture = false; EndDrag(); };
            MouseCaptureChanged += delegate { if (!Capture) EndDrag(); };
        }

        void EndDrag() {
            if (!dragging) return;
            dragging = false;
            RefreshTimer();
        }

        Rectangle Area {
            get { return Screen.FromPoint(new Point((int)x+side/2,y+side/2)).WorkingArea; }
        }
        void Fit(Rectangle area) {
            x = Math.Max(area.Left,Math.Min(x,area.Right-side));
            y = Math.Max(area.Top,Math.Min(y,area.Bottom-side));
        }
        public void Home() {
            Rectangle a = Screen.PrimaryScreen.WorkingArea;
            x = a.Right-side-40;
            y = a.Bottom-side;
            Fit(a);
        }
        public void ResizePet(int value) {
            if (side == value) return;
            Rectangle area = Area;
            x += (side-value)*.5;
            y += side-value;
            side = value;
            Fit(area);
            surface.Dispose();
            surface = new Surface(side);
            Draw();
        }
        void Draw() {
            if (!Visible || !IsHandleCreated) return;
            surface.Present(Handle,motion.File,new Point((int)Math.Round(x),y));
            UpdateBounds();
            Presented++;
        }
        void RefreshTimer() {
            timer.Enabled = Visible && !dragging && !paused && !menu.Visible;
            tick = 0;
            clock.Restart();
        }
        void Advance() {
            long now = clock.ElapsedTicks * Motion.Rate / Stopwatch.Frequency;
            if (now <= tick) return;
            // Drop time after suspend or a long UI stall, never jump across the screen.
            tick = Math.Max(tick,now-4);
            Rectangle area = Area;
            Fit(area);
            while (tick < now) {
                x += side * motion.Tick((x-area.Left)/side,(area.Right-side-x)/side);
                tick++;
            }
            Draw();
        }
        public void Toggle() {
            if (Visible) Hide();
            else { Fit(Area); Show(); Draw(); }
        }
        public void Pause() {
            paused = !paused;
            RefreshTimer();
        }
        public void Choose(string action) {
            motion.Choose(action);
            paused = false;
            if (!Visible) Toggle();
            RefreshTimer();
        }

        static ToolStripMenuItem Item(string title,bool selected,Action action) {
            return new ToolStripMenuItem(title,null,delegate { action(); }) { Checked=selected };
        }
        void Populate() {
            while (menu.Items.Count != 0) menu.Items[0].Dispose();
            menu.Items.Add(new ToolStripMenuItem("MuscleCat 3D   ·   1.0.0") { Enabled=false });
            string[] actions = {"auto","idle","left","right","curl"};
            string[] titles = {"自由活动","原地休息","往左散步","往右散步","举哑铃"};
            for (int i=0;i<actions.Length;i++) {
                string act = actions[i];
                menu.Items.Add(Item(titles[i],motion.Choice==act,delegate { Choose(act); }));
            }
            menu.Items.Add(new ToolStripSeparator());
            ToolStripMenuItem scale = new ToolStripMenuItem("小猫大小");
            foreach (int size in sizes) {
                int value = size;
                scale.DropDownItems.Add(Item(size+" px",size==side,delegate { ResizePet(value); }));
            }
            menu.Items.Add(scale);
            menu.Items.Add(Item("保持置顶",TopMost,delegate { TopMost=!TopMost; }));
            menu.Items.Add(Item(paused ? "继续活动" : "暂停",false,Pause));
            menu.Items.Add(Item(Visible ? "隐藏到托盘" : "显示小猫",false,Toggle));
            menu.Items.Add(Item("回到主屏右下角",false,delegate {
                Home(); TopMost=true; if (!Visible) Show(); Draw();
            }));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(Item("退出",false,Close));
        }

        void RestoreSettings() {
            try {
                string[] v = File.ReadAllLines(config);
                int sx, sy, size;
                if (v.Length != 4 || !int.TryParse(v[0],out sx) || !int.TryParse(v[1],out sy) ||
                    !int.TryParse(v[2],out size) || Array.IndexOf(sizes,size) < 0) return;
                side = size;
                TopMost = v[3] != "0";
                if (SystemInformation.VirtualScreen.Contains(sx,sy)) { x=sx; y=sy; }
                else Home();
            } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }

        protected override void OnFormClosed(FormClosedEventArgs e) {
            timer.Stop();
            if (!testing) {
                try {
                    Directory.CreateDirectory(Path.GetDirectoryName(config));
                    File.WriteAllLines(config,new string[]{((int)x).ToString(),y.ToString(),
                        side.ToString(),TopMost ? "1" : "0"});
                } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
            tray.Visible = false;
            tray.Dispose();
            menu.Dispose();
            timer.Dispose();
            surface.Dispose();
            base.OnFormClosed(e);
        }
    }
}
