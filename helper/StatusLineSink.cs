// ─────────────────────────────────────────────────────────────
// 状态栏接收器 statusline-sink.exe
//
// Claude Code 和反重力 agy 会运行这个程序，并通过"标准输入"交给它一段 JSON。
// 它负责把 JSON 里的限额数据存成文件，TokDeck 再去读这个文件。
//
// 用法：
//   statusline-sink.exe claude   接收 Claude Code 的数据，并转交给你原来的状态栏命令
//   statusline-sink.exe agy      接收反重力 agy 的数据
//
// 数据写在本程序所在文件夹旁边的 statusline 文件夹里：
//   %APPDATA%\TokDeck\bin\statusline-sink.exe
//   %APPDATA%\TokDeck\statusline\claude-code.json
//
// 为什么用 C#：这个程序会被频繁调用，必须启动得很快；
// 而 Windows 自带 C# 编译器（.NET Framework 4），不用额外安装任何东西。
// 编译：npm run build:sink
// ─────────────────────────────────────────────────────────────
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

static class StatusLineSink
{
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

    static int Main(string[] args)
    {
        string mode = args.Length > 0 ? args[0] : "";
        string payload = "";
        try
        {
            using (var reader = new StreamReader(Console.OpenStandardInput(), Utf8))
                payload = reader.ReadToEnd();
        }
        catch { }

        string output = "";
        try
        {
            string dataDir = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "statusline"));
            if (mode == "claude") output = HandleClaude(payload, dataDir);
            else if (mode == "agy") output = HandleAgy(payload, dataDir);
        }
        catch { }

        // 不管发生什么都要正常退出，不能影响 Claude Code 或 agy 的使用
        try
        {
            var stdout = new StreamWriter(Console.OpenStandardOutput(), Utf8);
            stdout.Write(output);
            stdout.Flush();
        }
        catch { }
        return 0;
    }

    // ── 反重力 agy ───────────────────────────────────────────────
    static string HandleAgy(string payload, string dataDir)
    {
        if (payload.IndexOf("\"remaining_fraction\"", StringComparison.Ordinal) < 0) return "TokDeck";
        // TokDeck 启动 agy 时会通过环境变量告诉我们写到哪里；没有的话写到备用位置
        string outPath = Environment.GetEnvironmentVariable("TOKDECK_SINK_OUT");
        if (string.IsNullOrEmpty(outPath)) outPath = Path.Combine(dataDir, "agy.json");
        WriteAtomic(outPath, payload);
        return "TokDeck";
    }

    // ── Claude Code ──────────────────────────────────────────────
    static string HandleClaude(string payload, string dataDir)
    {
        var json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        Dictionary<string, object> root = null;
        try { root = json.DeserializeObject(payload) as Dictionary<string, object>; } catch { }

        long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;

        // 1. 有限额数据就存下来（只存限额，不存你的对话、路径等其他信息）
        Dictionary<string, object> limits = null;
        if (root != null && root.ContainsKey("rate_limits"))
        {
            limits = root["rate_limits"] as Dictionary<string, object>;
            if (limits != null)
            {
                var snapshot = new Dictionary<string, object> { { "receivedAt", now }, { "rate_limits", limits } };
                WriteAtomic(Path.Combine(dataDir, "claude-code.json"), json.Serialize(snapshot));
            }
        }

        // 每次被调用都记一笔，TokDeck 用它判断"从没被调用"还是"调用了但没有限额数据"
        var ping = new Dictionary<string, object> { { "at", now }, { "hasLimits", limits != null } };
        WriteAtomic(Path.Combine(dataDir, "claude-ping.json"), json.Serialize(ping));

        // 2. 转交给你原来的状态栏命令，让它照常显示
        string original = ReadOriginalCommand(json, Path.Combine(dataDir, "claude-original.json"));
        if (!string.IsNullOrEmpty(original)) return RunOriginal(original, payload);

        // 3. 原来没有状态栏命令，就显示一行限额摘要
        return Summary(limits);
    }

    static string ReadOriginalCommand(JavaScriptSerializer json, string file)
    {
        try
        {
            if (!File.Exists(file)) return null;
            var root = json.DeserializeObject(File.ReadAllText(file, Utf8)) as Dictionary<string, object>;
            var statusLine = root != null && root.ContainsKey("statusLine") ? root["statusLine"] as Dictionary<string, object> : null;
            if (statusLine == null || !statusLine.ContainsKey("command")) return null;
            return Convert.ToString(statusLine["command"]);
        }
        catch { return null; }
    }

    static string RunOriginal(string command, string payload)
    {
        try
        {
            var psi = new ProcessStartInfo("cmd.exe", "/d /s /c \"" + command + "\"")
            {
                UseShellExecute = false,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                CreateNoWindow = true,
                StandardOutputEncoding = Utf8
            };
            using (var p = Process.Start(psi))
            {
                string result = "";
                var readThread = new Thread(() => { try { result = p.StandardOutput.ReadToEnd(); } catch { } });
                readThread.Start();
                try
                {
                    var stdin = new StreamWriter(p.StandardInput.BaseStream, Utf8);
                    stdin.Write(payload);
                    stdin.Close();
                }
                catch { }
                if (!p.WaitForExit(5000)) { try { p.Kill(); } catch { } }
                readThread.Join(1000);
                return result;
            }
        }
        catch { return ""; }
    }

    static string Summary(Dictionary<string, object> limits)
    {
        if (limits == null) return "";
        var parts = new List<string>();
        AddPart(parts, limits, "five_hour", "5h");
        AddPart(parts, limits, "seven_day", "周");
        return parts.Count == 0 ? "" : "额度 " + string.Join(" · ", parts.ToArray());
    }

    static void AddPart(List<string> parts, Dictionary<string, object> limits, string key, string label)
    {
        if (!limits.ContainsKey(key)) return;
        var window = limits[key] as Dictionary<string, object>;
        if (window == null || !window.ContainsKey("used_percentage")) return;
        try { parts.Add(label + " " + Math.Round(Convert.ToDouble(window["used_percentage"])) + "%"); } catch { }
    }

    // 先写临时文件再改名，避免 TokDeck 读到写了一半的文件
    static void WriteAtomic(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string tmp = path + "." + Process.GetCurrentProcess().Id + ".tmp";
        File.WriteAllText(tmp, content, Utf8);
        if (File.Exists(path)) File.Delete(path);
        File.Move(tmp, path);
    }
}
