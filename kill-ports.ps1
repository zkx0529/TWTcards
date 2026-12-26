$ErrorActionPreference = 'SilentlyContinue'

# 未传参数时使用项目默认端口；bat 会把用户输入的端口透传进来
if ($args.Count -gt 0) {
  $ports = @($args | ForEach-Object { [int]$_ })
} else {
  $ports = @(8787, 28887, 28888)
}
$projDir = (Get-Location).Path.TrimEnd('\')

function Get-ListeningPids([int[]]$targetPorts) {
  $found = New-Object System.Collections.Generic.HashSet[int]

  # 路径 A：Get-NetTCPConnection（结构化，覆盖 IPv4/IPv6）
  try {
    Get-NetTCPConnection -State Listen | ForEach-Object {
      if ($targetPorts -contains $_.LocalPort -and $_.OwningProcess -gt 4) {
        [void]$found.Add([int]$_.OwningProcess)
      }
    }
  } catch { }

  # 路径 B：netstat -ano（老系统兜底）
  try {
    netstat -ano | ForEach-Object {
      if ($_ -notmatch 'LISTENING') { return }
      $cols = ($_.Trim() -split '\s+')
      if ($cols.Count -lt 5) { return }
      if ($cols[1] -match ':(\d+)$') {
        $lp = [int]$Matches[1]
        if ($targetPorts -contains $lp) {
          $pid2 = [int]$cols[-1]
          if ($pid2 -gt 4) { [void]$found.Add($pid2) }
        }
      }
    }
  } catch { }

  return $found
}

function Test-PortFree([int]$p) {
  $t = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
  try { $t.Start(); $t.Stop(); return $true } catch { return $false }
}

$killed = New-Object System.Collections.Generic.List[string]

Write-Output '[1/2] 端口占用检查'
foreach ($p in $ports) {
  Write-Output ("  端口 {0} ..." -f $p)
  $busy = Get-ListeningPids @($p)
  if ($busy.Count -eq 0) {
    Write-Output '     未发现占用进程'
    continue
  }
  foreach ($procId in $busy) {
    $proc = Get-Process -Id $procId
    $pname = if ($proc) { $proc.ProcessName } else { 'unknown' }
    Write-Output ("     - 占用进程 {0} (PID {1})，正在结束 ..." -f $pname, $procId)
    & taskkill /F /T /PID $procId *> $null
    Start-Sleep -Milliseconds 300
    if (Get-Process -Id $procId) {
      Write-Output ("     x PID {0} 结束失败，请以管理员身份运行本文件" -f $procId)
    } else {
      Write-Output ("     - PID {0} 已结束" -f $procId)
      $killed.Add(("端口{0}/PID{1}" -f $p, $procId))
    }
  }
}

Write-Output '[2/2] 清理本项目残留 node.exe'
$stray = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like ('*' + $projDir + '*') })
if ($stray.Count -eq 0) {
  Write-Output '     无残留进程'
} else {
  foreach ($s in $stray) {
    Write-Output ("     - 残留 node.exe (PID {0})，正在结束 ..." -f $s.ProcessId)
    & taskkill /F /T /PID $s.ProcessId *> $null
    Start-Sleep -Milliseconds 300
    if (Get-Process -Id $s.ProcessId) {
      Write-Output ("     x PID {0} 结束失败，请以管理员身份运行本文件" -f $s.ProcessId)
    } else {
      $killed.Add(("node/PID{0}" -f $s.ProcessId))
    }
  }
}

Write-Output ''
Write-Output '=========== 复检（真实绑定测试） ==========='
$stillBusy = @()
foreach ($p in $ports) {
  if (Test-PortFree $p) {
    Write-Output ("  端口 {0}: 已释放" -f $p)
  } else {
    Write-Output ("  端口 {0}: 仍被占用" -f $p)
    $stillBusy += $p
  }
}

Write-Output ''
Write-Output '========================================'
if ($killed.Count -gt 0) {
  Write-Output ('已结束进程: ' + ($killed -join '、'))
}
if ($stillBusy.Count -eq 0) {
  Write-Output '全部端口已释放，现在可以重新运行启动脚本。'
} else {
  Write-Output ('仍有端口被占用: ' + ($stillBusy -join ',') + '，请以管理员身份重试。')
}
Write-Output '========================================'