using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("MuscleCat 3D")]
[assembly: AssemblyProduct("MuscleCat 3D")]
[assembly: AssemblyCompany("Yukuai-pop")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace MuscleCat {
    internal static class Program {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [STAThread]
        static int Main(string[] args) {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            try {
                bool first;
                using (Mutex mutex = new Mutex(true,@"Local\MuscleCat-3D-v1",out first)) {
                    if (!first) {
                        MessageBox.Show("小猫已经在运行。双击系统托盘里的小猫图标可以显示或隐藏它。","MuscleCat 3D");
                        return 0;
                    }
                    using (Pet pet = new Pet(false)) Application.Run(pet);
                }
                return 0;
            } catch (Exception error) {
                MessageBox.Show(error.Message,"MuscleCat 3D",MessageBoxButtons.OK,MessageBoxIcon.Error);
                return 1;
            }
        }
    }
}
