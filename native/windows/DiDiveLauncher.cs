// DI Dive Native Windows GUI Launcher (DI-Dive.exe)
// Compiled with Windows built-in .NET Framework 4.x csc.exe (C# 5 compatible, zero external deps).
// Target: /target:winexe /win32icon:assets\di-dive.ico
//
// Supported arguments:
//   --hud (default when no args)  Ensure local hub on :17420 is running & open Command HUD
//   --background                  Start/verify local hub on :17420 silently without opening browser
//   --mcp                         Delegate stdio JSON-RPC MCP server cleanly to src\mcp-server.js
//   --doctor                      Delegate diagnostics report cleanly to src\mcp-server.js
//   --version                     Print DI Dive version cleanly (delegates to src\mcp-server.js)
//   --install-hosts               Run scripts\install.js hidden and propagate exit code
//   --uninstall-hosts             Run scripts\uninstall.js hidden and propagate exit code

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace DiDiveLauncher
{
    internal sealed class RuntimeInfo
    {
        public string ExePath;
        public bool IsSeaCore;
    }

    internal sealed class HealthResult
    {
        public bool Healthy;
        public string Version;
        public string Service;
    }

    internal static class Program
    {
        private const int DefaultPort = 17420;
        private const int HealthWaitTimeoutMs = 8000;
        private const string DownloadUrl = "https://digitalintelligence.review/didive";
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        [STAThread]
        public static int Main(string[] args)
        {
            string mode = "hud";
            int port = DefaultPort;
            List<string> extraArgs = new List<string>();

            if (args != null && args.Length > 0)
            {
                bool modeSet = false;
                for (int i = 0; i < args.Length; i++)
                {
                    string a = args[i] ?? "";
                    string lower = a.ToLowerInvariant();
                    if (!modeSet && (lower == "--hud" || lower == "hud"))
                    {
                        mode = "hud";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--background" || lower == "background"))
                    {
                        mode = "background";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--mcp" || lower == "mcp"))
                    {
                        mode = "mcp";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--doctor" || lower == "doctor"))
                    {
                        mode = "doctor";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--version" || lower == "-v" || lower == "version"))
                    {
                        mode = "version";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--install-hosts" || lower == "install-hosts"))
                    {
                        mode = "install-hosts";
                        modeSet = true;
                    }
                    else if (!modeSet && (lower == "--uninstall-hosts" || lower == "uninstall-hosts"))
                    {
                        mode = "uninstall-hosts";
                        modeSet = true;
                    }
                    else if (lower.StartsWith("--port="))
                    {
                        int parsed;
                        if (int.TryParse(a.Substring(7), out parsed) && parsed >= 1 && parsed <= 65535)
                        {
                            port = parsed;
                        }
                        extraArgs.Add(a);
                    }
                    else if (lower == "--port" && i + 1 < args.Length)
                    {
                        int parsed;
                        if (int.TryParse(args[i + 1], out parsed) && parsed >= 1 && parsed <= 65535)
                        {
                            port = parsed;
                        }
                        extraArgs.Add(a);
                        extraArgs.Add(args[i + 1]);
                        i++;
                    }
                    else
                    {
                        extraArgs.Add(a);
                    }
                }
            }

            string appRoot = ResolveAppRoot();
            RuntimeInfo runtime = ResolveRuntime(appRoot);
            if (runtime == null)
            {
                string msg =
                    "DI Dive could not find its bundled runtime or Node.js 18+.\n\n" +
                    "Please reinstall DI Dive or install Node.js 18+:\n" +
                    DownloadUrl;
                try { Console.Error.WriteLine("[DI-Dive] " + msg.Replace("\n", " ")); } catch { }
                if (ShouldShowDialogs(mode))
                {
                    try
                    {
                        Application.EnableVisualStyles();
                        MessageBox.Show(
                            msg,
                            "DI Dive — Runtime Required",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Error);
                    }
                    catch { }
                }
                return 1;
            }

            if (mode == "install-hosts")
            {
                return RunHostScript(appRoot, runtime, "install-hosts", Path.Combine(appRoot, "scripts", "install.js"), extraArgs);
            }

            if (mode == "uninstall-hosts")
            {
                return RunHostScript(appRoot, runtime, "uninstall-hosts", Path.Combine(appRoot, "scripts", "uninstall.js"), extraArgs);
            }

            if (mode == "mcp")
            {
                return RunMcpDelegated(appRoot, runtime, extraArgs, true);
            }

            if (mode == "doctor")
            {
                List<string> docArgs = new List<string>();
                docArgs.Add("doctor");
                docArgs.AddRange(extraArgs);
                return RunMcpDelegated(appRoot, runtime, docArgs, false);
            }

            if (mode == "version")
            {
                return RunVersion(appRoot, runtime);
            }

            bool openBrowser = (mode != "background");
            return RunHudOrBackground(appRoot, runtime, port, openBrowser);
        }

        private static bool ShouldShowDialogs(string mode)
        {
            string noUi = Environment.GetEnvironmentVariable("DI_DIVE_NO_UI") ?? Environment.GetEnvironmentVariable("DI_DRIVE_NO_UI");
            if (noUi == "1" || string.Equals(noUi, "true", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            if (mode == "mcp") return false;
            return true;
        }

        private static string ResolveAppRoot()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory ?? "";
            baseDir = baseDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (string.IsNullOrEmpty(baseDir))
            {
                baseDir = Environment.CurrentDirectory;
            }

            string current = baseDir;
            for (int depth = 0; depth < 5; depth++)
            {
                if (File.Exists(Path.Combine(current, "src", "mcp-server.js")))
                {
                    return current;
                }
                DirectoryInfo parent = Directory.GetParent(current);
                if (parent == null) break;
                current = parent.FullName;
            }

            current = baseDir;
            for (int depth = 0; depth < 5; depth++)
            {
                if (File.Exists(Path.Combine(current, "package.json")))
                {
                    return current;
                }
                DirectoryInfo parent = Directory.GetParent(current);
                if (parent == null) break;
                current = parent.FullName;
            }

            return baseDir;
        }

        private static RuntimeInfo ResolveRuntime(string appRoot)
        {
            // 1) Bundled SEA runtime: <appRoot>\runtime\di-dive-core.exe or <appRoot>\di-dive-core.exe (plus legacy di-drive-core.exe fallback)
            string[] seaCandidates = new string[]
            {
                Path.Combine(appRoot, "runtime", "di-dive-core.exe"),
                Path.Combine(appRoot, "di-dive-core.exe"),
                Path.Combine(appRoot, "runtime", "di-drive-core.exe"),
                Path.Combine(appRoot, "di-drive-core.exe")
            };
            for (int i = 0; i < seaCandidates.Length; i++)
            {
                if (File.Exists(seaCandidates[i]))
                {
                    return new RuntimeInfo { ExePath = seaCandidates[i], IsSeaCore = true };
                }
            }

            // 2) Bundled Node runtime: <appRoot>\runtime\node.exe or <appRoot>\node.exe
            string[] bundledNodeCandidates = new string[]
            {
                Path.Combine(appRoot, "runtime", "node.exe"),
                Path.Combine(appRoot, "node.exe")
            };
            for (int i = 0; i < bundledNodeCandidates.Length; i++)
            {
                if (File.Exists(bundledNodeCandidates[i]))
                {
                    return new RuntimeInfo { ExePath = bundledNodeCandidates[i], IsSeaCore = false };
                }
            }

            // 3) node.exe on PATH
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] pathDirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < pathDirs.Length; i++)
            {
                string dir = pathDirs[i].Trim().Trim('"');
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir, "node.exe");
                    if (File.Exists(candidate))
                    {
                        return new RuntimeInfo { ExePath = candidate, IsSeaCore = false };
                    }
                }
                catch { }
            }

            // 4) Standard Program Files / LocalAppData Node.js install locations
            List<string> standardCandidates = new List<string>();
            try
            {
                string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
                if (!string.IsNullOrEmpty(pf)) standardCandidates.Add(Path.Combine(pf, "nodejs", "node.exe"));
            }
            catch { }
            try
            {
                string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
                if (!string.IsNullOrEmpty(pf86)) standardCandidates.Add(Path.Combine(pf86, "nodejs", "node.exe"));
            }
            catch { }
            try
            {
                string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!string.IsNullOrEmpty(localApp)) standardCandidates.Add(Path.Combine(localApp, "Programs", "nodejs", "node.exe"));
            }
            catch { }
            standardCandidates.Add(@"C:\Program Files\nodejs\node.exe");

            for (int i = 0; i < standardCandidates.Count; i++)
            {
                try
                {
                    if (File.Exists(standardCandidates[i]))
                    {
                        return new RuntimeInfo { ExePath = standardCandidates[i], IsSeaCore = false };
                    }
                }
                catch { }
            }

            return null;
        }

        private static string ReadExpectedPackageVersion(string appRoot)
        {
            try
            {
                string pkgPath = Path.Combine(appRoot, "package.json");
                if (!File.Exists(pkgPath)) return "";
                string raw = File.ReadAllText(pkgPath, Encoding.UTF8);
                Dictionary<string, object> parsed = Json.Deserialize<Dictionary<string, object>>(raw);
                if (parsed != null && parsed.ContainsKey("version") && parsed["version"] != null)
                {
                    return parsed["version"].ToString().Trim();
                }
            }
            catch { }
            return "";
        }

        private static HealthResult ProbeHealth(int port, int timeoutMs)
        {
            HealthResult res = new HealthResult { Healthy = false, Version = "", Service = "" };
            string healthUrl = "http://127.0.0.1:" + port + "/health";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(healthUrl);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.KeepAlive = false;
                req.Proxy = null;
                req.Accept = "application/json";

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) return res;
                    using (Stream stream = resp.GetResponseStream())
                    {
                        if (stream == null) return res;
                        using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                        {
                            string body = reader.ReadToEnd();
                            Dictionary<string, object> parsed = Json.Deserialize<Dictionary<string, object>>(body);
                            if (parsed == null) return res;

                            bool okVal = false;
                            if (parsed.ContainsKey("ok") && parsed["ok"] != null)
                            {
                                bool.TryParse(parsed["ok"].ToString(), out okVal);
                            }
                            string svc = (parsed.ContainsKey("service") && parsed["service"] != null)
                                ? parsed["service"].ToString().Trim()
                                : "";
                            string ver = (parsed.ContainsKey("version") && parsed["version"] != null)
                                ? parsed["version"].ToString().Trim()
                                : "";

                            res.Service = svc;
                            res.Version = ver;
                            res.Healthy = okVal && (string.IsNullOrEmpty(svc) || string.Equals(svc, "di-dive", StringComparison.OrdinalIgnoreCase) || string.Equals(svc, "di-drive", StringComparison.OrdinalIgnoreCase));
                            return res;
                        }
                    }
                }
            }
            catch
            {
                return res;
            }
        }

        private static bool VersionMatches(string expectedVersion, string liveVersion)
        {
            if (string.IsNullOrEmpty(expectedVersion)) return true;
            if (string.IsNullOrEmpty(liveVersion)) return false;
            return string.Equals(expectedVersion.Trim(), liveVersion.Trim(), StringComparison.OrdinalIgnoreCase);
        }

        private static int RunHudOrBackground(string appRoot, RuntimeInfo runtime, int port, bool openBrowser)
        {
            string expectedVersion = ReadExpectedPackageVersion(appRoot);
            string hudUrl = "http://127.0.0.1:" + port + "/hud";

            HealthResult existing = ProbeHealth(port, 900);
            if (existing.Healthy && VersionMatches(expectedVersion, existing.Version))
            {
                if (openBrowser)
                {
                    OpenHudUrl(hudUrl);
                }
                return 0;
            }

            string mcpServerPath = Path.Combine(appRoot, "src", "mcp-server.js");
            if (!runtime.IsSeaCore && !File.Exists(mcpServerPath))
            {
                string missingMsg = "DI Dive entrypoint not found at:\n" + mcpServerPath + "\n\nReinstall DI Dive from " + DownloadUrl;
                try { Console.Error.WriteLine("[DI-Dive] " + missingMsg.Replace("\n", " ")); } catch { }
                if (openBrowser && ShouldShowDialogs("hud"))
                {
                    try
                    {
                        Application.EnableVisualStyles();
                        MessageBox.Show(missingMsg, "DI Dive — Missing Files", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                    catch { }
                }
                return 1;
            }

            List<string> spawnArgs = new List<string>();
            if (!runtime.IsSeaCore)
            {
                spawnArgs.Add(mcpServerPath);
            }
            spawnArgs.Add("hud");
            spawnArgs.Add("--port=" + port);

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = runtime.ExePath,
                Arguments = BuildCommandLine(spawnArgs),
                WorkingDirectory = appRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };

            Process child = null;
            try
            {
                child = Process.Start(psi);
            }
            catch (Exception ex)
            {
                string errMsg = "Failed to start DI Dive service: " + ex.Message;
                try { Console.Error.WriteLine("[DI-Dive] " + errMsg); } catch { }
                if (openBrowser && ShouldShowDialogs("hud"))
                {
                    try
                    {
                        Application.EnableVisualStyles();
                        MessageBox.Show(errMsg, "DI Dive — Launch Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                    catch { }
                }
                return 1;
            }

            Stopwatch sw = Stopwatch.StartNew();
            HealthResult live = null;
            while (sw.ElapsedMilliseconds < HealthWaitTimeoutMs)
            {
                Thread.Sleep(200);
                live = ProbeHealth(port, 700);
                if (live.Healthy)
                {
                    break;
                }
                if (child != null)
                {
                    try
                    {
                        if (child.HasExited && child.ExitCode != 0)
                        {
                            break;
                        }
                    }
                    catch { }
                }
            }

            if (live != null && live.Healthy)
            {
                if (openBrowser)
                {
                    OpenHudUrl(hudUrl);
                }
                return 0;
            }

            string failMsg = "DI Dive did not become healthy on http://127.0.0.1:" + port + "/health within " + (HealthWaitTimeoutMs / 1000) + " seconds.";
            try { Console.Error.WriteLine("[DI-Dive] " + failMsg); } catch { }
            if (openBrowser && ShouldShowDialogs("hud"))
            {
                try
                {
                    Application.EnableVisualStyles();
                    MessageBox.Show(failMsg, "DI Dive — Startup Timeout", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
                catch { }
            }
            return 1;
        }

        private static void OpenHudUrl(string hudUrl)
        {
            string[] chromeCandidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe")
            };
            for (int i = 0; i < chromeCandidates.Length; i++)
            {
                try
                {
                    if (!string.IsNullOrEmpty(chromeCandidates[i]) && File.Exists(chromeCandidates[i]))
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = chromeCandidates[i],
                            Arguments = BuildCommandLine(new string[] { "--app=" + hudUrl, "--window-size=1180,820", "--class=DiDriveHud" }),
                            UseShellExecute = false
                        });
                        return;
                    }
                }
                catch { }
            }

            string[] edgeCandidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe")
            };
            for (int i = 0; i < edgeCandidates.Length; i++)
            {
                try
                {
                    if (!string.IsNullOrEmpty(edgeCandidates[i]) && File.Exists(edgeCandidates[i]))
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = edgeCandidates[i],
                            Arguments = BuildCommandLine(new string[] { "--app=" + hudUrl, "--window-size=1180,820" }),
                            UseShellExecute = false
                        });
                        return;
                    }
                }
                catch { }
            }

            try
            {
                Process.Start(new ProcessStartInfo(hudUrl) { UseShellExecute = true });
            }
            catch { }
        }

        private static int RunHostScript(string appRoot, RuntimeInfo runtime, string seaSubcmd, string scriptPath, List<string> extraArgs)
        {
            List<string> cmdArgs = new List<string>();
            if (runtime.IsSeaCore)
            {
                cmdArgs.Add(seaSubcmd);
            }
            else
            {
                if (!File.Exists(scriptPath))
                {
                    try { Console.Error.WriteLine("[DI-Dive] Missing script: " + scriptPath); } catch { }
                    return 1;
                }
                cmdArgs.Add(scriptPath);
            }
            if (extraArgs != null) cmdArgs.AddRange(extraArgs);

            return RunChildAndWait(runtime.ExePath, cmdArgs, appRoot, true, false);
        }

        private static int RunMcpDelegated(string appRoot, RuntimeInfo runtime, List<string> forwardedArgs, bool forwardStdin)
        {
            string mcpServerPath = Path.Combine(appRoot, "src", "mcp-server.js");
            List<string> cmdArgs = new List<string>();
            if (!runtime.IsSeaCore)
            {
                if (!File.Exists(mcpServerPath))
                {
                    try { Console.Error.WriteLine("[DI-Dive] Missing MCP server entrypoint: " + mcpServerPath); } catch { }
                    return 1;
                }
                cmdArgs.Add(mcpServerPath);
            }
            if (forwardedArgs != null) cmdArgs.AddRange(forwardedArgs);

            return RunChildAndWait(runtime.ExePath, cmdArgs, appRoot, true, forwardStdin);
        }

        private static int RunVersion(string appRoot, RuntimeInfo runtime)
        {
            string mcpServerPath = Path.Combine(appRoot, "src", "mcp-server.js");
            List<string> cmdArgs = new List<string>();
            if (!runtime.IsSeaCore && File.Exists(mcpServerPath))
            {
                cmdArgs.Add(mcpServerPath);
            }
            cmdArgs.Add("--version");

            if (runtime.IsSeaCore || File.Exists(mcpServerPath))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = runtime.ExePath,
                        Arguments = BuildCommandLine(cmdArgs),
                        WorkingDirectory = appRoot,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden,
                        RedirectStandardInput = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = new UTF8Encoding(false),
                        StandardErrorEncoding = new UTF8Encoding(false)
                    };
                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            try { proc.StandardInput.Close(); } catch { }
                            string stdout = proc.StandardOutput.ReadToEnd().Trim();
                            if (!proc.WaitForExit(5000))
                            {
                                try { proc.Kill(); } catch { }
                            }
                            if (!string.IsNullOrEmpty(stdout))
                            {
                                Console.Out.WriteLine(stdout);
                                Console.Out.Flush();
                                return proc.ExitCode;
                            }
                        }
                    }
                }
                catch { }
            }

            string pkgVer = ReadExpectedPackageVersion(appRoot);
            Console.Out.WriteLine(string.IsNullOrEmpty(pkgVer) ? "di-dive" : ("di-dive v" + pkgVer));
            Console.Out.Flush();
            return 0;
        }

        private static Thread StartStreamPump(Stream src, Stream dst, bool closeDstOnEof)
        {
            Thread t = new Thread(delegate()
            {
                byte[] buf = new byte[4096];
                try
                {
                    int read;
                    while ((read = src.Read(buf, 0, buf.Length)) > 0)
                    {
                        if (dst != null && dst != Stream.Null)
                        {
                            try
                            {
                                dst.Write(buf, 0, read);
                                dst.Flush();
                            }
                            catch
                            {
                                break;
                            }
                        }
                    }
                }
                catch { }
                finally
                {
                    if (closeDstOnEof && dst != null && dst != Stream.Null)
                    {
                        try { dst.Close(); } catch { }
                    }
                }
            });
            t.IsBackground = true;
            t.Start();
            return t;
        }

        private static int RunChildAndWait(string fileName, List<string> arguments, string workingDirectory, bool hidden, bool forwardStdin)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = BuildCommandLine(arguments),
                    WorkingDirectory = workingDirectory,
                    UseShellExecute = false,
                    CreateNoWindow = hidden,
                    WindowStyle = hidden ? ProcessWindowStyle.Hidden : ProcessWindowStyle.Normal,
                    RedirectStandardInput = forwardStdin,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process proc = Process.Start(psi))
                {
                    if (proc == null) return 1;
                    Stream parentOut = Stream.Null;
                    Stream parentErr = Stream.Null;
                    try { parentOut = Console.OpenStandardOutput(); } catch { }
                    try { parentErr = Console.OpenStandardError(); } catch { }

                    Thread outThread = StartStreamPump(proc.StandardOutput.BaseStream, parentOut, false);
                    Thread errThread = StartStreamPump(proc.StandardError.BaseStream, parentErr, false);
                    if (forwardStdin)
                    {
                        Stream parentIn = Stream.Null;
                        try { parentIn = Console.OpenStandardInput(); } catch { }
                        StartStreamPump(parentIn, proc.StandardInput.BaseStream, true);
                    }

                    proc.WaitForExit();
                    try { outThread.Join(3000); } catch { }
                    try { errThread.Join(3000); } catch { }
                    return proc.ExitCode;
                }
            }
            catch (Exception ex)
            {
                try { Console.Error.WriteLine("[DI-Dive] Process execution failed: " + ex.Message); } catch { }
                return 1;
            }
        }

        private static string BuildCommandLine(IEnumerable<string> args)
        {
            StringBuilder sb = new StringBuilder();
            bool first = true;
            foreach (string arg in args)
            {
                if (!first) sb.Append(' ');
                first = false;
                sb.Append(QuoteArg(arg ?? ""));
            }
            return sb.ToString();
        }

        private static string QuoteArg(string arg)
        {
            if (arg.Length == 0) return "\"\"";
            bool needsQuotes = false;
            for (int i = 0; i < arg.Length; i++)
            {
                char c = arg[i];
                if (c == ' ' || c == '\t' || c == '"' || c == '\n' || c == '\r')
                {
                    needsQuotes = true;
                    break;
                }
            }
            if (!needsQuotes) return arg;

            StringBuilder sb = new StringBuilder();
            sb.Append('"');
            int backslashes = 0;
            for (int i = 0; i < arg.Length; i++)
            {
                char c = arg[i];
                if (c == '\\')
                {
                    backslashes++;
                }
                else if (c == '"')
                {
                    sb.Append('\\', backslashes * 2 + 1);
                    sb.Append('"');
                    backslashes = 0;
                }
                else
                {
                    if (backslashes > 0)
                    {
                        sb.Append('\\', backslashes);
                        backslashes = 0;
                    }
                    sb.Append(c);
                }
            }
            if (backslashes > 0)
            {
                sb.Append('\\', backslashes * 2);
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
