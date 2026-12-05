using System;
using System.Threading;
using System.Windows.Forms;

namespace AICockpitCompanion
{
    internal static class Program
    {
        [STAThread]
        public static int Main(string[] args)
        {
            foreach (string arg in args)
            {
                if (string.Equals(arg, "--self-test", StringComparison.OrdinalIgnoreCase))
                {
                    return SelfTest.Run();
                }
            }

            bool createdNew;
            using (var mutex = new Mutex(true, @"Local\AICockpitCompanionSingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    return 0;
                }

                bool minimized = false;
                foreach (string arg in args)
                {
                    if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase))
                    {
                        minimized = true;
                    }
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayAppContext(minimized));
                return 0;
            }
        }
    }
}
