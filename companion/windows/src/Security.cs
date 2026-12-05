using System;
using System.Collections.Generic;
using System.IO;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;

namespace AICockpitCompanion
{
    internal static class SecurityHelper
    {
        private static readonly byte[] DpapiEntropy = Encoding.UTF8.GetBytes("AI-Cockpit-Companion-v1");
        private static readonly object LogLock = new object();

        private static readonly Regex[] SecretPatterns = new[]
        {
            new Regex(@"ya29\.[A-Za-z0-9._-]+", RegexOptions.Compiled),
            new Regex(@"1//[A-Za-z0-9._/-]+", RegexOptions.Compiled),
            new Regex(@"GOCSPX-[A-Za-z0-9._-]+", RegexOptions.Compiled),
            new Regex(@"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", RegexOptions.Compiled),
            new Regex(@"(Bearer\s+)[A-Za-z0-9._~+/=-]+", RegexOptions.IgnoreCase | RegexOptions.Compiled),
            new Regex(@"\b(ac|acd|lh)_[A-Za-z0-9_-]{12,}", RegexOptions.Compiled),
            new Regex(@"""(access_token|refresh_token|id_token|deviceToken|pairCode)""\s*:\s*""[^""]+""", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        };

        public static string AppDataDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AICockpitCompanion"
                );
            }
        }

        public static string ProfilesDir { get { return Path.Combine(AppDataDir, "profiles"); } }
        public static string LogsDir { get { return Path.Combine(AppDataDir, "logs"); } }
        public static string LogFilePath { get { return Path.Combine(LogsDir, "companion.log"); } }

        public static void EnsureSecureDirectory(string path)
        {
            Directory.CreateDirectory(path);
            try
            {
                var identity = WindowsIdentity.GetCurrent();
                if (identity != null && identity.User != null)
                {
                    var security = new DirectorySecurity();
                    security.SetAccessRuleProtection(true, false);
                    security.AddAccessRule(new FileSystemAccessRule(
                        identity.User,
                        FileSystemRights.FullControl,
                        InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                        PropagationFlags.None,
                        AccessControlType.Allow
                    ));
                    Directory.SetAccessControl(path, security);
                }
            }
            catch
            {
                // Best effort on filesystems without NTFS ACL support
            }
        }

        public static byte[] ProtectBytes(byte[] plain)
        {
            return ProtectedData.Protect(plain, DpapiEntropy, DataProtectionScope.CurrentUser);
        }

        public static byte[] UnprotectBytes(byte[] cipher)
        {
            return ProtectedData.Unprotect(cipher, DpapiEntropy, DataProtectionScope.CurrentUser);
        }

        public static string ProtectString(string plainText)
        {
            if (string.IsNullOrEmpty(plainText)) return string.Empty;
            var encrypted = ProtectBytes(Encoding.UTF8.GetBytes(plainText));
            return Convert.ToBase64String(encrypted);
        }

        public static string UnprotectString(string cipherBase64)
        {
            if (string.IsNullOrEmpty(cipherBase64)) return string.Empty;
            var raw = Convert.FromBase64String(cipherBase64);
            var plain = UnprotectBytes(raw);
            return Encoding.UTF8.GetString(plain);
        }

        public static string RedactSensitiveText(string input)
        {
            if (string.IsNullOrEmpty(input)) return string.Empty;
            string current = input;
            current = SecretPatterns[0].Replace(current, "[REDACTED_TOKEN]");
            current = SecretPatterns[1].Replace(current, "[REDACTED_REFRESH]");
            current = SecretPatterns[2].Replace(current, "[REDACTED_SECRET]");
            current = SecretPatterns[3].Replace(current, "[REDACTED_JWT]");
            current = SecretPatterns[4].Replace(current, "$1[REDACTED_BEARER]");
            current = SecretPatterns[5].Replace(current, "[REDACTED_KEY]");
            current = SecretPatterns[6].Replace(current, "\"$1\":\"[REDACTED]\"");
            return current;
        }

        public static void Log(string level, string message)
        {
            try
            {
                lock (LogLock)
                {
                    EnsureSecureDirectory(LogsDir);
                    if (File.Exists(LogFilePath))
                    {
                        var info = new FileInfo(LogFilePath);
                        if (info.Length > 1024 * 1024)
                        {
                            var backup = LogFilePath + ".1";
                            if (File.Exists(backup)) File.Delete(backup);
                            File.Move(LogFilePath, backup);
                        }
                    }
                    string safe = RedactSensitiveText(message);
                    string line = string.Format("{0:yyyy-MM-ddTHH:mm:ssZ} [{1}] {2}{3}",
                        DateTime.UtcNow, level, safe, Environment.NewLine);
                    File.AppendAllText(LogFilePath, line, Encoding.UTF8);
                }
            }
            catch
            {
                // Never crash on log write error
            }
        }

        public static void SecureDeleteDirectory(string path)
        {
            if (!Directory.Exists(path)) return;
            try
            {
                foreach (var file in Directory.GetFiles(path, "*", SearchOption.AllDirectories))
                {
                    try
                    {
                        File.SetAttributes(file, FileAttributes.Normal);
                        var len = new FileInfo(file).Length;
                        if (len > 0 && len <= 1024 * 1024)
                        {
                            File.WriteAllBytes(file, new byte[len]);
                        }
                    }
                    catch { }
                }
                Directory.Delete(path, true);
            }
            catch
            {
                try { Directory.Delete(path, true); } catch { }
            }
        }
    }
}
