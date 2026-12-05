using System;
using System.Collections.Generic;
using System.Diagnostics;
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
        private static readonly Regex EmailPattern = new Regex(@"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", RegexOptions.Compiled);

        private static readonly Regex[] SecretPatterns = new[]
        {
            new Regex(@"ya29\.[A-Za-z0-9._-]+", RegexOptions.Compiled),
            new Regex(@"1//[A-Za-z0-9._/-]+", RegexOptions.Compiled),
            new Regex(@"GOCSPX-[A-Za-z0-9._-]+", RegexOptions.Compiled),
            new Regex(@"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", RegexOptions.Compiled),
            new Regex(@"(Bearer\s+)[A-Za-z0-9._~+/=-]+", RegexOptions.IgnoreCase | RegexOptions.Compiled),
            new Regex(@"\b(ac|acd|lhc|lh|whsec)_[A-Za-z0-9_-]{8,}", RegexOptions.Compiled),
            new Regex(@"\bWIN-[A-Z0-9]{4,6}-[A-Z0-9]{4,6}\b", RegexOptions.IgnoreCase | RegexOptions.Compiled),
            new Regex(@"""(access_token|refresh_token|id_token|deviceToken|pairCode|X-Sync-Signature)""\s*:\s*""[^""]+""", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        };

        public static string AppDataDirOverrideForTests { get; set; }

        public static string AppDataDir
        {
            get
            {
                if (!string.IsNullOrEmpty(AppDataDirOverrideForTests))
                {
                    return AppDataDirOverrideForTests;
                }
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AICockpitCompanion"
                );
            }
        }

        public static string ProfilesDir { get { return Path.Combine(AppDataDir, "profiles"); } }
        public static string RuntimeRootDir { get { return Path.Combine(AppDataDir, "runtime"); } }
        public static string LogsDir { get { return Path.Combine(AppDataDir, "logs"); } }
        public static string LogFilePath { get { return Path.Combine(LogsDir, "companion.log"); } }

        public static void EnsureSecureDirectory(string path)
        {
            EnsureSecureDirectoryStrict(path, false);
        }

        public static void EnsureSecureDirectoryStrict(string path, bool cleanupOnFailure)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                throw new InvalidOperationException("ACL_ENFORCEMENT_FAILED: Đường dẫn thư mục trống.");
            }

            bool createdFresh = false;
            if (Directory.Exists(path))
            {
                var diExisting = new DirectoryInfo(path);
                if ((diExisting.Attributes & FileAttributes.ReparsePoint) != 0)
                {
                    throw new InvalidOperationException("ACL_ENFORCEMENT_FAILED: Phát hiện symlink/reparse point không an toàn tại " + path);
                }
            }
            else
            {
                Directory.CreateDirectory(path);
                createdFresh = true;
            }

            try
            {
                var identity = WindowsIdentity.GetCurrent();
                if (identity == null || identity.User == null)
                {
                    throw new InvalidOperationException("ACL_ENFORCEMENT_FAILED: Không xác định được Windows user hiện tại.");
                }
                SecurityIdentifier currentUserSid = identity.User;

                var security = new DirectorySecurity();
                security.SetAccessRuleProtection(true, false);
                security.AddAccessRule(new FileSystemAccessRule(
                    currentUserSid,
                    FileSystemRights.FullControl,
                    InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                    PropagationFlags.None,
                    AccessControlType.Allow
                ));
                Directory.SetAccessControl(path, security);

                // Verify ACL was actually enforced and not bypassed
                if (!VerifyUserOnlyDirectoryAcl(path, currentUserSid))
                {
                    throw new InvalidOperationException("ACL_ENFORCEMENT_FAILED: Kiểm tra lại quyền NTFS không khớp chủ sở hữu hiện tại.");
                }
            }
            catch
            {
                if (cleanupOnFailure && createdFresh)
                {
                    try { Directory.Delete(path, true); } catch { }
                }
                throw;
            }
        }

        public static bool VerifyUserOnlyDirectoryAcl(string path, SecurityIdentifier expectedUserSid)
        {
            var actual = Directory.GetAccessControl(path, AccessControlSections.Access);
            if (!actual.AreAccessRulesProtected)
            {
                return false;
            }
            AuthorizationRuleCollection rules = actual.GetAccessRules(true, true, typeof(SecurityIdentifier));
            if (rules.Count == 0)
            {
                return false;
            }
            foreach (AuthorizationRule rule in rules)
            {
                var fsRule = rule as FileSystemAccessRule;
                if (fsRule == null) return false;
                var sid = fsRule.IdentityReference as SecurityIdentifier;
                if (sid == null || !sid.Equals(expectedUserSid))
                {
                    return false;
                }
                if (fsRule.AccessControlType != AccessControlType.Allow)
                {
                    return false;
                }
            }
            return true;
        }

        public static void AtomicWriteProtectedBytes(string destPath, byte[] plainBytes)
        {
            if (plainBytes == null) throw new ArgumentNullException("plainBytes");
            byte[] cipher = null;
            try
            {
                cipher = ProtectBytes(plainBytes);
                AtomicWritePreEncryptedBytes(destPath, cipher);
            }
            finally
            {
                Array.Clear(plainBytes, 0, plainBytes.Length);
                if (cipher != null) Array.Clear(cipher, 0, cipher.Length);
            }
        }

        public static void AtomicWritePreEncryptedBytes(string destPath, byte[] protectedBytes)
        {
            if (protectedBytes == null || protectedBytes.Length == 0)
            {
                throw new ArgumentException("Dữ liệu mã hóa không được rỗng.");
            }
            string dir = Path.GetDirectoryName(destPath);
            EnsureSecureDirectoryStrict(dir, false);
            string tmpPath = destPath + ".tmp." + Guid.NewGuid().ToString("N");
            try
            {
                using (var fs = new FileStream(tmpPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                {
                    fs.Write(protectedBytes, 0, protectedBytes.Length);
                    fs.Flush(true);
                }
                if (File.Exists(destPath))
                {
                    File.Replace(tmpPath, destPath, null, true);
                }
                else
                {
                    File.Move(tmpPath, destPath);
                }
            }
            finally
            {
                if (File.Exists(tmpPath))
                {
                    try { File.Delete(tmpPath); } catch { }
                }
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
            byte[] raw = Encoding.UTF8.GetBytes(plainText);
            try
            {
                byte[] encrypted = ProtectBytes(raw);
                return Convert.ToBase64String(encrypted);
            }
            finally
            {
                Array.Clear(raw, 0, raw.Length);
            }
        }

        public static string UnprotectString(string cipherBase64)
        {
            if (string.IsNullOrEmpty(cipherBase64)) return string.Empty;
            byte[] raw = Convert.FromBase64String(cipherBase64);
            byte[] plain = UnprotectBytes(raw);
            try
            {
                return Encoding.UTF8.GetString(plain);
            }
            finally
            {
                Array.Clear(plain, 0, plain.Length);
            }
        }

        public static string RedactSensitiveText(string input, bool redactEmails = true)
        {
            if (string.IsNullOrEmpty(input)) return string.Empty;
            string current = input;
            current = SecretPatterns[0].Replace(current, "[REDACTED_TOKEN]");
            current = SecretPatterns[1].Replace(current, "[REDACTED_REFRESH]");
            current = SecretPatterns[2].Replace(current, "[REDACTED_SECRET]");
            current = SecretPatterns[3].Replace(current, "[REDACTED_JWT]");
            current = SecretPatterns[4].Replace(current, "$1[REDACTED_BEARER]");
            current = SecretPatterns[5].Replace(current, "[REDACTED_KEY]");
            current = SecretPatterns[6].Replace(current, "[REDACTED_PAIR_CODE]");
            current = SecretPatterns[7].Replace(current, "\"$1\":\"[REDACTED]\"");
            if (redactEmails)
            {
                current = EmailPattern.Replace(current, "[REDACTED_EMAIL]");
            }
            return current;
        }

        public static void Log(string level, string message)
        {
            try
            {
                lock (LogLock)
                {
                    EnsureSecureDirectoryStrict(LogsDir, false);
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
                    string safe = RedactSensitiveText(message, true);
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

        public static void BestEffortDeleteDirectory(string path)
        {
            if (string.IsNullOrEmpty(path) || !Directory.Exists(path)) return;
            try
            {
                foreach (var file in Directory.GetFiles(path, "*", SearchOption.AllDirectories))
                {
                    try
                    {
                        File.SetAttributes(file, FileAttributes.Normal);
                        var len = new FileInfo(file).Length;
                        // Best-effort overwrite in userspace; SSD/NVMe wear-leveling may still retain old physical blocks.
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

        public static int CleanupOrphanRuntimeDirectories()
        {
            int cleaned = 0;
            try
            {
                if (!Directory.Exists(RuntimeRootDir)) return 0;
                int selfPid = Process.GetCurrentProcess().Id;
                var liveCompanionPids = new HashSet<int>();
                foreach (var p in Process.GetProcessesByName("AICockpitCompanion"))
                {
                    try { liveCompanionPids.Add(p.Id); } catch { }
                }

                foreach (var dir in Directory.GetDirectories(RuntimeRootDir))
                {
                    string name = Path.GetFileName(dir);
                    if (!name.StartsWith("ac-run-") && !name.StartsWith("ac-auth-")) continue;

                    bool ownedByOtherLiveCompanion = false;
                    string pidFile = Path.Combine(dir, ".pid");
                    if (File.Exists(pidFile))
                    {
                        try
                        {
                            int ownerPid;
                            if (int.TryParse(File.ReadAllText(pidFile, Encoding.UTF8).Trim(), out ownerPid))
                            {
                                if (ownerPid != selfPid && liveCompanionPids.Contains(ownerPid))
                                {
                                    ownedByOtherLiveCompanion = true;
                                }
                            }
                        }
                        catch { }
                    }

                    if (!ownedByOtherLiveCompanion)
                    {
                        BestEffortDeleteDirectory(dir);
                        cleaned += 1;
                    }
                }
            }
            catch (Exception ex)
            {
                Log("WARN", "Orphan runtime cleanup failed: " + ex.Message);
            }
            return cleaned;
        }

        public static string Base64UrlEncode(byte[] bytes)
        {
            return Convert.ToBase64String(bytes)
                .TrimEnd('=')
                .Replace('+', '-')
                .Replace('/', '_');
        }

        public static byte[] Base64UrlDecode(string input)
        {
            string s = (input ?? string.Empty).Replace('-', '+').Replace('_', '/');
            int pad = (4 - (s.Length % 4)) % 4;
            if (pad > 0) s = s + new string('=', pad);
            return Convert.FromBase64String(s);
        }

        public static string ComputeSha256Hex(string input)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(input ?? string.Empty);
            using (var sha = SHA256.Create())
            {
                byte[] digest = sha.ComputeHash(bytes);
                var sb = new StringBuilder(digest.Length * 2);
                for (int i = 0; i < digest.Length; i++)
                {
                    sb.Append(digest[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        public static void GenerateP256KeyPair(out string protectedPrivateBlobBase64, out Dictionary<string, string> publicKeyJwk)
        {
            var creationParams = new CngKeyCreationParameters
            {
                ExportPolicy = CngExportPolicies.AllowPlaintextExport
            };
            using (var key = CngKey.Create(CngAlgorithm.ECDsaP256, null, creationParams))
            {
                byte[] pubBlob = key.Export(CngKeyBlobFormat.EccPublicBlob);
                // BCRYPT_ECCPUBLIC_BLOB for P-256: 8-byte header ("ECS1" + cbKey=32) + 32-byte X + 32-byte Y = 72 bytes
                if (pubBlob.Length != 72)
                {
                    throw new InvalidOperationException("Unexpected P-256 EccPublicBlob length: " + pubBlob.Length);
                }
                byte[] xBytes = new byte[32];
                byte[] yBytes = new byte[32];
                Buffer.BlockCopy(pubBlob, 8, xBytes, 0, 32);
                Buffer.BlockCopy(pubBlob, 40, yBytes, 0, 32);

                publicKeyJwk = new Dictionary<string, string>
                {
                    { "kty", "EC" },
                    { "crv", "P-256" },
                    { "x", Base64UrlEncode(xBytes) },
                    { "y", Base64UrlEncode(yBytes) }
                };

                byte[] privBlob = key.Export(CngKeyBlobFormat.EccPrivateBlob);
                try
                {
                    protectedPrivateBlobBase64 = Convert.ToBase64String(ProtectBytes(privBlob));
                }
                finally
                {
                    Array.Clear(privBlob, 0, privBlob.Length);
                }
            }
        }

        public static string SignP256Canonical(string protectedPrivateBlobBase64, string canonicalMessage)
        {
            byte[] encrypted = Convert.FromBase64String(protectedPrivateBlobBase64);
            byte[] privBlob = UnprotectBytes(encrypted);
            try
            {
                using (var key = CngKey.Import(privBlob, CngKeyBlobFormat.EccPrivateBlob))
                using (var ecdsa = new ECDsaCng(key))
                {
                    ecdsa.HashAlgorithm = CngAlgorithm.Sha256;
                    byte[] payload = Encoding.UTF8.GetBytes(canonicalMessage);
                    byte[] sig = ecdsa.SignData(payload);
                    return Base64UrlEncode(sig);
                }
            }
            finally
            {
                Array.Clear(privBlob, 0, privBlob.Length);
            }
        }

        public static bool VerifyP256Canonical(Dictionary<string, string> publicKeyJwk, string canonicalMessage, string signatureBase64Url)
        {
            try
            {
                byte[] xBytes = Base64UrlDecode(publicKeyJwk["x"]);
                byte[] yBytes = Base64UrlDecode(publicKeyJwk["y"]);
                if (xBytes.Length != 32 || yBytes.Length != 32) return false;

                byte[] pubBlob = new byte[72];
                // BCRYPT_ECDSA_PUBLIC_P256_MAGIC = 0x31534345 ('ECS1' LE)
                pubBlob[0] = 0x45; pubBlob[1] = 0x43; pubBlob[2] = 0x53; pubBlob[3] = 0x31;
                pubBlob[4] = 0x20; pubBlob[5] = 0x00; pubBlob[6] = 0x00; pubBlob[7] = 0x00;
                Buffer.BlockCopy(xBytes, 0, pubBlob, 8, 32);
                Buffer.BlockCopy(yBytes, 0, pubBlob, 40, 32);

                byte[] sigBytes = Base64UrlDecode(signatureBase64Url);
                using (var key = CngKey.Import(pubBlob, CngKeyBlobFormat.EccPublicBlob))
                using (var ecdsa = new ECDsaCng(key))
                {
                    ecdsa.HashAlgorithm = CngAlgorithm.Sha256;
                    return ecdsa.VerifyData(Encoding.UTF8.GetBytes(canonicalMessage), sigBytes);
                }
            }
            catch
            {
                return false;
            }
        }
    }
}
