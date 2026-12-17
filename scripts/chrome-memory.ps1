# Memory of a fresh Chrome (throwaway profile) with the same sites open, for comparison with
# `node test/run.js memory`. Sums private bytes and working set over Chrome's process tree.
param([string[]]$Sites = @('https://www.youtube.com/watch?v=aqz-KE-bpKQ','https://en.wikipedia.org/wiki/Cappadocia','https://github.com/electron/electron','https://www.reddit.com/r/nba/','https://www.bbc.com/news'), [int]$Settle = 45)
$exe = @("$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$dir = Join-Path $env:TEMP ("trim-chrome-mem-" + [guid]::NewGuid().ToString('N'))
$p = Start-Process -FilePath $exe -ArgumentList (@("--user-data-dir=$dir", '--no-first-run', '--no-default-browser-check', '--new-window') + $Sites) -PassThru
Start-Sleep -Seconds $Settle
$all = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'"
$tree = @($all | Where-Object { $_.CommandLine -like "*$dir*" })
$ids = @($tree | ForEach-Object { $_.ProcessId })
# children that don't carry the flag (crashpad etc.)
$more = $true; while ($more) { $more = $false; foreach ($q in $all) { if ($ids -notcontains $q.ProcessId -and $ids -contains $q.ParentProcessId) { $ids += $q.ProcessId; $more = $true } } }
$procs = $ids | ForEach-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue }
$priv = [math]::Round(($procs | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)
$ws = [math]::Round(($procs | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
foreach ($q in ($procs | Sort-Object PrivateMemorySize64 -Descending)) {
  $cl = ($all | Where-Object { $_.ProcessId -eq $q.Id }).CommandLine
  $type = if ($cl -match '--type=([\w-]+)') { $Matches[1] } else { 'browser' }
  $svc = if ($cl -match '--utility-sub-type=([\w.]+)') { $Matches[1] } else { '' }
  '{0,-10} {1,5} MB {2}' -f $type, [math]::Round($q.PrivateMemorySize64 / 1MB), $svc
}
"CHROME processes=$($procs.Count) privateMB=$priv workingSetMB=$ws"
$procs | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
