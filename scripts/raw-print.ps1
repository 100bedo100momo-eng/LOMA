param(
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [Parameter(Mandatory = $true)][string]$FilePath
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $FilePath)) {
  Write-Error "File not found: $FilePath"
  exit 2
}

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public static class LomaRawPrinter
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOA
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern int StartDocPrinter(IntPtr hPrinter, int level, DOCINFOA di);

    [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
}
"@

$handle = [IntPtr]::Zero
if (-not [LomaRawPrinter]::OpenPrinter($PrinterName, [ref]$handle, [IntPtr]::Zero)) {
  $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  Write-Error "OpenPrinter failed for '$PrinterName' (Win32 $code)"
  exit 3
}

$doc = New-Object 'LomaRawPrinter+DOCINFOA'
$doc.pDocName = 'LOMA raw label'
$doc.pOutputFile = $null
$doc.pDataType = 'RAW'

try {
  if ([LomaRawPrinter]::StartDocPrinter($handle, 1, $doc) -eq 0) {
    $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "StartDocPrinter failed (Win32 $code)"
  }
  if (-not [LomaRawPrinter]::StartPagePrinter($handle)) {
    $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "StartPagePrinter failed (Win32 $code)"
  }

  $bytes = [System.IO.File]::ReadAllBytes($FilePath)
  $ptr = [Runtime.InteropServices.Marshal]::AllocCoTaskMem($bytes.Length)
  try {
    [Runtime.InteropServices.Marshal]::Copy($bytes, 0, $ptr, $bytes.Length)
    $written = 0
    if (-not [LomaRawPrinter]::WritePrinter($handle, $ptr, $bytes.Length, [ref]$written)) {
      $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
      throw "WritePrinter failed (Win32 $code)"
    }
    if ($written -ne $bytes.Length) {
      throw "WritePrinter wrote $written of $($bytes.Length) bytes"
    }
  }
  finally {
    [Runtime.InteropServices.Marshal]::FreeCoTaskMem($ptr)
  }

  [void][LomaRawPrinter]::EndPagePrinter($handle)
  [void][LomaRawPrinter]::EndDocPrinter($handle)
  Write-Output "OK $written bytes -> $PrinterName"
}
finally {
  [void][LomaRawPrinter]::ClosePrinter($handle)
}
