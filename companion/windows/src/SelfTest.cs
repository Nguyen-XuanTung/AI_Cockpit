using System;
using System.IO;
using System.Text;

namespace AICockpitCompanion
{
    internal static class SelfTest
    {
        public static int Run()
        {
            try
            {
                // 1. DPAPI roundtrip
                string sample = "sample-opaque-payload-for-dpapi-roundtrip";
                string protectedStr = SecurityHelper.ProtectString(sample);
                string unprotected = SecurityHelper.UnprotectString(protectedStr);
                if (unprotected != sample || protectedStr == sample)
                {
                    Console.Error.WriteLine("FAIL: DPAPI roundtrip mismatch");
                    return 1;
                }

                // 2. Secret redaction in logs
                string rawLog = "Error token=ya29.fake_access_token refresh=1//fake_refresh Bearer acd_1234567890abcdef";
                string redacted = SecurityHelper.RedactSensitiveText(rawLog);
                if (redacted.Contains("ya29.") || redacted.Contains("1//") || redacted.Contains("acd_123456"))
                {
                    Console.Error.WriteLine("FAIL: Log redaction missed secret");
                    return 1;
                }

                // 3. Parse agy usage + 1970-01-01 sentinel + credits
                string sampleUsage = @"{
                  ""status"":""SUCCESS"",
                  ""command"":{""name"":""usage"",""data"":{""groups"":[
                    {""name"":""Gemini Models"",""description"":""Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen"",""buckets"":[
                      {""id"":""gemini-weekly"",""name"":""Weekly Limit Remaining"",""window"":""weekly"",""remaining_fraction"":0.42,""reset_time"":""2026-12-10T19:39:31Z""},
                      {""id"":""gemini-5h"",""name"":""Five Hour Limit Remaining"",""window"":""5h"",""remaining_fraction"":1.0,""reset_time"":""1970-01-01T00:00:00Z""}
                    ]}
                  ]}}
                }";
                string sampleCredits = @"{""status"":""SUCCESS"",""command"":{""name"":""credits"",""data"":{""remaining_credits"":250}}}";
                var parsed = AgyRunner.ParseUsageAndCredits(sampleUsage, sampleCredits, "2026-12-05T10:00:00Z");
                if (!parsed.Success || parsed.Quotas.Count != 3)
                {
                    Console.Error.WriteLine("FAIL: Usage/credits parse count mismatch");
                    return 1;
                }
                if (parsed.Quotas[1].resetAtUtc != null)
                {
                    Console.Error.WriteLine("FAIL: 1970-01-01 reset sentinel should normalize to null");
                    return 1;
                }
                if (parsed.InferredPlanTier != "pro")
                {
                    Console.Error.WriteLine("FAIL: Plan inference expected pro");
                    return 1;
                }

                // 4. Backoff monotonicity
                if (SyncClient.ComputeBackoffSeconds(0) >= SyncClient.ComputeBackoffSeconds(3))
                {
                    Console.Error.WriteLine("FAIL: Backoff did not increase");
                    return 1;
                }

                // 5. Check agy binary probe (non-fatal if CI runner has no agy)
                string agyPath = AgyRunner.FindAgyExecutable(null);
                Console.WriteLine("SELF_TEST_OK dpapi=pass redaction=pass parse=pass backoff=pass agy_detected=" + (!string.IsNullOrEmpty(agyPath)));
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("FAIL: " + ex);
                return 1;
            }
        }
    }
}
