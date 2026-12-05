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
            bool allowLocalHttp = false;
            bool experimentalFileProfiles = false;
            bool minimized = false;

            foreach (string arg in args)
            {
                if (string.Equals(arg, "--self-test", StringComparison.OrdinalIgnoreCase))
                {
                    return SelfTest.Run();
                }
                if (string.Equals(arg, "--allow-local-http", StringComparison.OrdinalIgnoreCase))
                {
                    allowLocalHttp = true;
                }
                if (string.Equals(arg, "--enable-experimental-file-profiles", StringComparison.OrdinalIgnoreCase))
                {
                    experimentalFileProfiles = true;
                }
                if (string.Equals(arg, "--minimized", StringComparison.OrdinalIgnoreCase))
                {
                    minimized = true;
                }
            }

            bool createdNew;
            using (var mutex = new Mutex(true, @"Local\AICockpitCompanionSingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    return 0;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayAppContext(minimized, allowLocalHttp, experimentalFileProfiles));
                return 0;
            }
        }
    }
}
