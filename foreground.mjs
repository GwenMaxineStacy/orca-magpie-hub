import { execFile } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";

const WINDOW_MS = 4000;

const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
$source = '
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[StructLayout(LayoutKind.Sequential)]
public struct FgRect { public int L, T, R, B; }

[StructLayout(LayoutKind.Sequential)]
public struct FgPlacement {
  public uint Length, Flags, ShowCmd;
  public int MinX, MinY, MaxX, MaxY;
  public FgRect Normal;
}

public static class MagpieFg {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int index);
  [DllImport("user32.dll")] static extern int GetWindowTextLengthW(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out FgRect r);
  [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref FgPlacement p);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr p, uint flags, StringBuilder s, ref int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);

  static string Norm(string path) {
    try { return Path.GetFullPath(path).TrimEnd(new char[] { (char)92 }).ToLowerInvariant(); }
    catch { return ""; }
  }

  static string ImagePath(uint pid) {
    IntPtr p = OpenProcess(0x1000, false, pid);
    if (p == IntPtr.Zero) return "";
    try {
      StringBuilder s = new StringBuilder(1024);
      int n = s.Capacity;
      return QueryFullProcessImageNameW(p, 0, s, ref n) ? s.ToString() : "";
    } finally { CloseHandle(p); }
  }

  public static string[] Candidates(string program) {
    string want = Norm(program);
    List<string> found = new List<string>();
    if (want.Length == 0) return found.ToArray();
    Dictionary<uint, bool> mine = new Dictionary<uint, bool>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      try {
        if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
        int ex = GetWindowLongW(h, -20);
        int st = GetWindowLongW(h, -16);
        if ((ex & 0x80) != 0 || (ex & 0x08000000) != 0) return true;
        if ((ex & 0x8) != 0 && (st & 0xC00000) != 0xC00000 && (st & 0x40000) == 0) return true;
        int cloaked;
        if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && (cloaked & 5) != 0) return true;
        int len = GetWindowTextLengthW(h);
        if (len <= 0) return true;
        StringBuilder title = new StringBuilder(len + 1);
        GetWindowTextW(h, title, title.Capacity);
        if (Regex.IsMatch(title.ToString(), "tray|\u6258\u76d8", RegexOptions.IgnoreCase)) return true;
        FgRect r;
        if (IsIconic(h)) {
          FgPlacement pl = new FgPlacement();
          pl.Length = (uint)Marshal.SizeOf(typeof(FgPlacement));
          if (!GetWindowPlacement(h, ref pl)) return true;
          r = pl.Normal;
        } else if (!GetWindowRect(h, out r)) return true;
        if (r.R - r.L < 320 || r.B - r.T < 240) return true;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (pid == 0) return true;
        bool ok;
        if (!mine.TryGetValue(pid, out ok)) {
          ok = Norm(ImagePath(pid)) == want;
          mine[pid] = ok;
        }
        if (ok) found.Add(h.ToInt64().ToString() + ":" + pid.ToString());
      } catch { }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }

  static bool Fore(IntPtr h) {
    IntPtr f = GetForegroundWindow();
    return f != IntPtr.Zero && (f == h || GetAncestor(f, 3) == h);
  }

  static bool Settle(IntPtr h) {
    for (int i = 0; i < 6; i++) {
      if (Fore(h)) {
        Thread.Sleep(120);
        return Fore(h) && IsWindow(h) && !IsIconic(h);
      }
      Thread.Sleep(50);
    }
    return false;
  }

  static bool Attempt(IntPtr h) {
    BringWindowToTop(h);
    SetForegroundWindow(h);
    return Settle(h);
  }

  public static bool Activate(long handle) {
    IntPtr h = new IntPtr(handle);
    if (!IsWindow(h)) return false;
    if (IsIconic(h)) {
      ShowWindowAsync(h, 9);
      for (int i = 0; i < 20 && IsIconic(h); i++) Thread.Sleep(50);
      if (IsIconic(h)) return false;
    }
    if ((Fore(h) && Settle(h)) || Attempt(h)) return true;
    IntPtr front = GetForegroundWindow();
    uint pid;
    uint other = front == IntPtr.Zero ? 0u : GetWindowThreadProcessId(front, out pid);
    uint me = GetCurrentThreadId();
    bool joined = other != 0 && other != me && AttachThreadInput(me, other, true);
    try { if (Attempt(h)) return true; }
    finally { if (joined) AttachThreadInput(me, other, false); }
    return false;
  }
}
'
try {
  $deadline = [DateTime]::UtcNow.AddMilliseconds([int]$env:MAGPIE_FG_MS)
  $program = $env:MAGPIE_FG_PROGRAM
  Add-Type -TypeDefinition $source
  $web = @{}
  $done = $false
  do {
    foreach ($entry in [MagpieFg]::Candidates($program)) {
      $parts = $entry.Split(':')
      $procId = [int]$parts[1]
      if (-not $web.ContainsKey($procId)) {
        $line = $null
        try { $line = (Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $procId)).CommandLine } catch { }
        $web[$procId] = [bool]($line -and ($line -match '(?i)^\s*(?:"[^"]*"|\S+)\s+web(?:\s|$)'))
      }
      if ($web[$procId]) { continue }
      if ([MagpieFg]::Activate([long]$parts[0])) { $done = $true; break }
    }
    if ($done) { break }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($done) { '1' } else { '0' }
} catch {
  '0'
}
`;



export async function focusMagpie(program) {
  if (
    process.platform !== "win32" ||
    typeof program !== "string" ||
    program.includes("\0") ||
    !isAbsolute(program)
  ) return false;
  const shell = join(
    process.env.SystemRoot || "C:\\Windows",
    "System32", "WindowsPowerShell", "v1.0", "powershell.exe",
  );
  return new Promise(done => {
    try {
      const child = execFile(
        shell,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SCRIPT],
        {
          windowsHide: true,
          timeout: WINDOW_MS + 6000,
          maxBuffer: 4096,
          env: {
            ...process.env,
            MAGPIE_FG_PROGRAM: resolve(program),
            MAGPIE_FG_MS: String(WINDOW_MS),
          },
        },
        (error, stdout) => done(!error && String(stdout).trim() === "1"),
      );
      child.stdin?.end();
    } catch {
      done(false);
    }
  });
}
