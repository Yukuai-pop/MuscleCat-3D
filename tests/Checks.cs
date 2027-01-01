using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Collections.Generic;

namespace MuscleCat {
    internal static class Checks {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
        [DllImport("user32.dll")] static extern int GetGuiResources(IntPtr process,int type);
        static void Require(bool ok,string message) {
            if (!ok) throw new Exception(message);
        }

        static void CheckMotion() {
            Motion m = new Motion();
            HashSet<string> visited = new HashSet<string>();
            double x = 1.2;
            for (int i=0;i<5000;i++) {
                Require(m.Index >= 0 && m.Index < Motion.Frames[m.Clip],"Frame outside loop");
                visited.Add(m.Clip);
                x += m.Tick(x,2.4-x);
                Require(x >= 0 && x <= 2.4,"Off screen");
            }
            Require(visited.Count == Motion.Frames.Count,"Missing automatic action");
            m = new Motion();
            m.Choose("left");
            for (int i=0;i<11;i++) {
                m.Tick(0,1);
                Require(m.Clip=="to-left" && m.Index==i,"Entry sequence");
            }
            for (int i=0;i<32;i++) {
                Require(m.Tick(0,1)==0,"Wall crossing");
                Require(m.Clip=="left" && m.Index==i,"Walk cycle");
            }
            m.Choose("curl");
            for (int i=10;i>=0;i--) {
                m.Tick(0,1);
                Require(m.Clip=="to-left" && m.Index==i,"Exit sequence");
            }
            for (int i=0;i<13;i++) m.Tick(0,1);
            Require(m.Clip=="curl" && m.Index==0,"Pending action");
            m.Choose("idle");
            for (int i=0;i<83;i++) m.Tick(1,1);
            Require(m.Clip=="idle","Return to idle");
            Console.WriteLine("PASS  Motion, boundaries and queued changes");
        }

        static void CheckCache() {
            Process proc = Process.GetCurrentProcess();
            int handles = GetGuiResources(proc.Handle,0);
            int count = 0;
            for (int pass=0;pass<2;pass++) {
                using (Surface cache = new Surface(192)) {
                    foreach (var clip in Motion.Frames) {
                        for (int i=0;i<clip.Value;i++) {
                            string key = Motion.Key(clip.Key,i);
                            IntPtr first = cache.Frame(key);
                            Require(first==cache.Frame(key),"Unstable cache");
                            count++;
                        }
                    }
                }
                Require(GetGuiResources(proc.Handle,0) <= handles+3,"Leaking GDI objects");
            }
            Console.WriteLine("PASS  {0} RGBA frames, two cache cycles with GDI cleanup",count/2);
        }

        static void Pump(int ms) {
            Stopwatch t = Stopwatch.StartNew();
            while (t.ElapsedMilliseconds < ms) {
                Application.DoEvents();
                System.Threading.Thread.Sleep(2);
            }
        }

        static void CheckWindow() {
            using (Pet pet = new Pet(true)) {
                pet.Show();
                Pump(350);
                Point center = pet.PointToScreen(new Point(96,96));
                Require(WindowFromPoint(center)==pet.Handle,"Pet center obscured or missing");
                Require(WindowFromPoint(pet.PointToScreen(new Point(1,1)))!=pet.Handle,"Opaque corner");
                pet.Pause();
                int frames = pet.Presented;
                Pump(150);
                Require(frames==pet.Presented,"Pause failed");
                pet.Toggle();
                pet.Pause();
                Pump(150);
                Require(frames==pet.Presented,"Hidden pet still playing");
                pet.Toggle();
                foreach (int side in new int[]{144,320,240,192}) {
                    pet.ResizePet(side);
                    Require(pet.Width==side && pet.Height==side,"Scale failed");
                }
                pet.ContextMenuStrip.Show(pet,new Point(10,10));
                Pump(100);
                Require(pet.ContextMenuStrip.Visible,"Missing menu");
                pet.ContextMenuStrip.Close();
                Console.WriteLine("PASS  Hit testing, pause, hide, scale and context menu");
                int start = pet.Left;
                pet.Choose("left");
                Pump(2050);
                Require(pet.Left < start,"Did not walk left");
                pet.Choose("right");
                Pump(2350);
                Require(pet.Track=="right","Did not turn right");
                pet.Choose("curl");
                Pump(2450);
                Require(pet.Track=="curl","Did not lift");
                pet.Choose("auto");
                Pump(3100);
                Require(pet.Track=="idle","Did not settle");
                Console.WriteLine("PASS  Left, right, curl and auto");
                Process proc = Process.GetCurrentProcess();
                TimeSpan cpu = proc.TotalProcessorTime;
                frames = pet.Presented;
                Stopwatch clock = Stopwatch.StartNew();
                Pump(10000);
                double secs = clock.Elapsed.TotalSeconds;
                double fps = (pet.Presented-frames)/secs;
                double load = (proc.TotalProcessorTime-cpu).TotalSeconds*100/(secs*Environment.ProcessorCount);
                proc.Refresh();
                Console.WriteLine("10s, 192px: {0:F2} presents/s, CPU {1:F2}%, working set {2:F1} MiB",
                    fps,load,proc.WorkingSet64/1048576.0);
                Require(fps > 25,"Low presentation rate");
                pet.Close();
            }
        }
        [STAThread]
        static int Main() {
            try {
                SetProcessDPIAware();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
                CheckMotion();
                CheckCache();
                CheckWindow();
                return 0;
            } catch (Exception error) {
                Console.Error.WriteLine(error);
                return 1;
            }
        }
    }
}
