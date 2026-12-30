param(
    [ValidateSet('Start','Run','Stop','Status','Validate','Recover','Menu','Watch')][string]$Action='Menu',
    [Alias('Profile')][string]$Mode='balanced', [string]$SessionId='', [string]$RequestId='',
    [int]$OwnerPid=0, [long]$OwnerStartTicks=0, [string]$RuntimeRoot='', [string]$ControlRoot='', [switch]$Human
)
$ErrorActionPreference='Stop'
$script:Root=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\')
if(-not $RuntimeRoot){$RuntimeRoot=$Root}
if(-not $ControlRoot){$ControlRoot=$RuntimeRoot}
$script:RuntimeRoot=[IO.Path]::GetFullPath($RuntimeRoot).TrimEnd('\')
$script:ControlRoot=[IO.Path]::GetFullPath($ControlRoot).TrimEnd('\')
$script:Self=$MyInvocation.MyCommand.Path
$script:StateDir=Join-Path $RuntimeRoot 'state'; $script:Logs=Join-Path $RuntimeRoot 'logs'
$script:ControlStateDir=Join-Path $ControlRoot 'state'
$script:SessionFile=Join-Path $StateDir 'session.json'; $script:StopFile=Join-Path $ControlStateDir 'stop.request'
$script:Engine=Join-Path $Root 'engine\winws.exe'
$script:Shell=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$script:MutexName='Global\DnikBypass.Session.v1'
function Is-Admin { $i=[Security.Principal.WindowsIdentity]::GetCurrent(); ([Security.Principal.WindowsPrincipal]::new($i)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
function Protect-RuntimeFile([string]$Path) {
    if(-not (Is-Admin)){return}
    $prefix=$StateDir.TrimEnd('\')+'\'
    if(-not $Path.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){return}
    $takeown=Join-Path ([Environment]::SystemDirectory) 'takeown.exe'
    & $takeown /F $Path /A /D Y | Out-Null
    if($LASTEXITCODE -ne 0){throw 'Failed to secure runtime state file'}
}
function Quote-Argument([string]$Text) { '"'+([regex]::Replace([regex]::Replace($Text,'(\\*)"','$1$1\"'),'(\\+)$','$1$1'))+'"' }
function Write-JsonAtomic($Value,[string]$Path) {
    $temp=$Path+'.'+$PID+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
    [IO.File]::WriteAllText($temp,($Value|ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($true))
    try { if([IO.File]::Exists($Path)){[IO.File]::Replace($temp,$Path,[NullString]::Value)}else{[IO.File]::Move($temp,$Path)} }
    finally { if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)} }
    Protect-RuntimeFile $Path
}
function Read-Session { if(Test-Path -LiteralPath $SessionFile){ try { Get-Content -LiteralPath $SessionFile -Encoding UTF8 -Raw|ConvertFrom-Json } catch { throw 'Session file is unreadable; do not start another engine. Restore its backup or inspect it first.' } } }
function Identity($Process) { [pscustomobject]@{Pid=$Process.Id;StartTicks=$Process.StartTime.ToUniversalTime().Ticks;Path=$Process.MainModule.FileName} }
function Matches-Process($Identity,[switch]$CheckPath) {
    if(-not $Identity -or -not $Identity.Pid){return $false}
    try { $p=Get-Process -Id ([int]$Identity.Pid) -ErrorAction Stop; if($p.StartTime.ToUniversalTime().Ticks -ne [long]$Identity.StartTicks){return $false}; if($CheckPath -and -not [string]::Equals($p.MainModule.FileName,[string]$Identity.Path,[StringComparison]::OrdinalIgnoreCase)){return $false}; return $true } catch { return $false }
}
function Open-SessionMutex([int]$Milliseconds=0) {
    $m=[Threading.Mutex]::new($false,$MutexName)
    try { $acquired=$false; try{$acquired=$m.WaitOne($Milliseconds)}catch [Threading.AbandonedMutexException]{$acquired=$true}; if(-not $acquired){$m.Dispose(); return $null}; return $m } catch {$m.Dispose();throw}
}
function Close-Mutex($Mutex) { if($Mutex){try{$Mutex.ReleaseMutex()}finally{$Mutex.Dispose()}} }
function Get-Status {
    $s=Read-Session
    if(-not $s){return [pscustomobject]@{Phase='Stopped';Active=$false;Message='No managed session'} }
    [pscustomobject]@{Phase=$s.Phase;Active=(Matches-Process $s.Worker);SessionId=$s.SessionId;Profile=$s.Profile;EngineAlive=(Matches-Process $s.Child);Error=$s.Error;RestoreError=$s.RestoreError;RecoveryComplete=$s.RecoveryComplete;WorkerPid=$s.Worker.Pid;EnginePid=$s.Child.Pid;UpdatedUtc=$s.UpdatedUtc}
}
function Save-Session($Session) { $Session.UpdatedUtc=[DateTime]::UtcNow.ToString('o'); Write-JsonAtomic $Session $SessionFile }
function Verify-Engine {
    $manifest=Get-Content -LiteralPath (Join-Path $Root 'engine-manifest.json') -Encoding UTF8 -Raw|ConvertFrom-Json
    $files=@($manifest.Files); if(-not $files.Count){throw 'Empty engine manifest'}
    $seen=@{}; $engineDir=Join-Path $Root 'engine'
    foreach($f in $files){
        if($f.Name -notmatch '^[A-Za-z0-9_.-]+$' -or $f.Name -in @('.','..') -or $seen.ContainsKey($f.Name)){throw 'Invalid or duplicate engine manifest entry'}
        $seen[$f.Name]=$true; $item=Get-Item -LiteralPath (Join-Path $engineDir $f.Name)
        if($item.PSIsContainer -or $item.Length -ne [long]$f.Size){throw ('Engine file differs: '+$f.Name)}
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw ('Engine file is in a cloud-synced/reparse folder: '+$f.Name+'. Move Dnik-Bypass to a local folder such as C:\Dnik-Bypass.')}
        if((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne [string]$f.SHA256){throw ('Engine SHA256 mismatch: '+$f.Name)}
    }
    foreach($item in Get-ChildItem -LiteralPath $engineDir -Force){if($item.PSIsContainer -or -not $seen.ContainsKey($item.Name)){throw ('Unmanifested engine entry: '+$item.Name)}}
    if(-not $seen.ContainsKey('winws.exe')){throw 'winws.exe missing from manifest'}
}
function Get-Profile([string]$Id) {
    if($Id -notmatch '^[a-z0-9][a-z0-9-]{0,47}$'){throw 'Invalid profile ID'}
    $p=Get-Content -LiteralPath (Join-Path $Root ('profiles\'+$Id+'.json')) -Encoding UTF8 -Raw|ConvertFrom-Json
    if($p.Id -ne $Id -or -not $p.Arguments -or $p.Arguments -is [string]){throw 'Invalid profile schema'}
    $argsOut=@(foreach($a in $p.Arguments){
        if($a -isnot [string] -or $a -match '[\x00\r\n]' -or $a -match '^--(daemon|service|dry-run|pidfile)(=|$)'){throw 'Invalid profile argument'}
        $a.Replace('{ROOT}',$Root)
    }); [pscustomobject]@{Id=$Id;Name=$p.Name;Arguments=$argsOut}
}
function Start-Self([string]$NextAction,[string]$NextProfile,[switch]$Wait,[string]$Nonce='') {
    $a=@('-NoProfile','-ExecutionPolicy','Bypass','-File',$Self,'-Action',$NextAction,'-Profile',$NextProfile,'-RuntimeRoot',$RuntimeRoot,'-ControlRoot',$ControlRoot)
    if($Nonce){$a+=@('-SessionId',$Nonce)}; if($RequestId){$a+=@('-RequestId',$RequestId)}
    if($OwnerPid){$a+=@('-OwnerPid',[string]$OwnerPid,'-OwnerStartTicks',[string]$OwnerStartTicks)}
    $options=@{FilePath=$Shell;ArgumentList=(($a|ForEach-Object{Quote-Argument $_})-join ' ');WindowStyle='Hidden';PassThru=$true;WorkingDirectory=$Root}
    if(-not (Is-Admin)){$options.Verb='RunAs'}
    $p=Start-Process @options
    if($Wait -and -not $p.WaitForExit(30000)){throw 'Administrator operation is still running; inspect Status before retrying'}
    if($Wait){$p.Refresh();if($p.ExitCode -ne 0){throw ('Administrator operation failed: '+$NextAction+' (exit '+$p.ExitCode+'). Check STATUS.cmd and logs.')}}
    $p
}
function Stop-OwnedChild($Session) {
    if(-not $Session.Child){return}
    if(-not [string]::Equals([string]$Session.Child.Path,$Engine,[StringComparison]::OrdinalIgnoreCase)){throw 'Session engine path is not owned by this package'}
    if(Matches-Process $Session.Child -CheckPath){$p=Get-Process -Id $Session.Child.Pid; $p.Kill(); if(-not $p.WaitForExit(10000)){throw 'Owned engine did not exit'}}
}
function Snapshot-Zapret {
    $s=Get-CimInstance Win32_Service -Filter "Name='zapret'" -ErrorAction SilentlyContinue
    if(-not $s){return [pscustomobject]@{Exists=$false;WasRunning=$false;ImagePath=$null;Start=$null;ProcessId=0}}
    if($s.State -notin @('Running','Stopped')){throw ('zapret is in a transitional state: '+$s.State)}
    $r=Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\zapret'
    [pscustomobject]@{Exists=$true;WasRunning=($s.State -eq 'Running');ImagePath=$r.ImagePath;Start=$r.Start;ProcessId=[int]$s.ProcessId}
}
function Restore-Zapret($Session) {
    $b=$Session.OriginalZapret; if(-not $b -or -not $b.Exists -or -not $b.WasRunning){return}
    $s=Get-CimInstance Win32_Service -Filter "Name='zapret'" -ErrorAction SilentlyContinue; if(-not $s){throw 'Original zapret service no longer exists; nothing was reinstalled'}
    $r=Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\zapret'
    if($r.ImagePath -ne $b.ImagePath -or [int]$r.Start -ne [int]$b.Start){throw 'zapret configuration changed during the session; automatic restart was skipped'}
    if($s.State -eq 'Running'){return}
    if(@(Get-Process -Name winws -ErrorAction SilentlyContinue).Count){throw 'Another standalone winws is running; original service restart was deferred to avoid overlap. Close it yourself, then use Recover.'}
    if($s.State -eq 'Stop Pending'){(Get-Service zapret).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(15))}
    Start-Service -Name zapret; (Get-Service zapret).WaitForStatus('Running',[TimeSpan]::FromSeconds(15))
}
function Recover-Stale([string]$ExpectedId='') {
    $s=Read-Session; if(-not $s -or ($ExpectedId -and $s.SessionId -ne $ExpectedId)){return}
    if(Matches-Process $s.Worker){throw 'Managed worker is still active; use Stop'}
    if($s.RecoveryComplete){return}
    if($s.Root -ne $Root){throw 'Session belongs to a different package location; automatic recovery refused'}
    try { Stop-OwnedChild $s; Restore-Zapret $s; $s.RestoreError=$null; $s.RecoveryComplete=$true; $s.Phase='Recovered' }
    catch {$s.RestoreError=$_.Exception.Message; $s.Phase='RecoveryFailed'; throw}
    finally {Save-Session $s}
}
function Add-JobRuntime {
    if('DnikBypass.NativeJob' -as [type]){return}
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
namespace DnikBypass {
 public sealed class NativeJob : IDisposable {
  IntPtr job;
  [StructLayout(LayoutKind.Sequential)] struct Basic { public long ProcessTime,JobTime; public uint Flags; public UIntPtr Min,Max; public uint Active; public UIntPtr Affinity; public uint Priority,Scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct Counters { public ulong A,B,C,D,E,F; }
  [StructLayout(LayoutKind.Sequential)] struct Limits { public Basic Basic; public Counters IO; public UIntPtr ProcessMemory,JobMemory,PeakProcess,PeakJob; }
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Startup { public int cb; public string reserved,desktop,title; public int x,y,xsize,ysize,xchars,ychars,fill; public uint flags; public short show,reserved2; public IntPtr reservedPtr,input,output,error; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public IntPtr process,thread; public uint pid,tid; }
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a,string n);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j,int c,ref Limits x,uint s);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,System.Text.StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string dir,ref Startup si,out Info pi);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr p,uint e);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateFile(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public NativeJob() {
   job=CreateJobObject(IntPtr.Zero,null); if(job==IntPtr.Zero)throw new Win32Exception();
   Limits l=new Limits(); l.Basic.Flags=0x2000;
   if(!SetInformationJobObject(job,9,ref l,(uint)Marshal.SizeOf(typeof(Limits)))) { int e=Marshal.GetLastWin32Error();Dispose();throw new Win32Exception(e); }
  }
  public Process Start(string app,string command,string directory,string stdout,string stderr) {
   using(FileStream o=new FileStream(stdout,FileMode.Create,FileAccess.Write,FileShare.ReadWrite))
   using(FileStream e=new FileStream(stderr,FileMode.Create,FileAccess.Write,FileShare.ReadWrite)) {
    IntPtr input=CreateFile("NUL",0x80000000,3,IntPtr.Zero,3,0,IntPtr.Zero);
    if(input==new IntPtr(-1))throw new Win32Exception();
    try {
     Startup s=new Startup();s.cb=Marshal.SizeOf(typeof(Startup));s.flags=0x100;s.input=input;s.output=o.SafeFileHandle.DangerousGetHandle();s.error=e.SafeFileHandle.DangerousGetHandle();
     if(!SetHandleInformation(s.input,1,1)||!SetHandleInformation(s.output,1,1)||!SetHandleInformation(s.error,1,1))throw new Win32Exception();
     Info p; if(!CreateProcess(app,new System.Text.StringBuilder(command),IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,directory,ref s,out p))throw new Win32Exception();
    try { if(!AssignProcessToJobObject(job,p.process))throw new Win32Exception(); Process child=Process.GetProcessById((int)p.pid); IntPtr retainedHandle=child.Handle; if(ResumeThread(p.thread)==0xffffffff){child.Dispose();throw new Win32Exception();} return child; }
     catch {TerminateProcess(p.process,1);throw;} finally {CloseHandle(p.thread);CloseHandle(p.process);}
    } finally {CloseHandle(input);}
   }
  }
  public void Dispose() { if(job!=IntPtr.Zero){CloseHandle(job);job=IntPtr.Zero;} GC.SuppressFinalize(this); }
  ~NativeJob(){Dispose();}
 }
}
'@
}
function Invoke-Validation([string]$OnlyProfile='') {
    Verify-Engine; Add-JobRuntime
    $results=@(); $profiles=if($OnlyProfile){$null=Get-Profile $OnlyProfile;@(Get-Item -LiteralPath (Join-Path $Root ('profiles\'+$OnlyProfile+'.json')))}else{@(Get-ChildItem -LiteralPath (Join-Path $Root 'profiles') -Filter '*.json' -File)}
    if(-not $profiles.Count){throw 'No profiles found'}
    foreach($file in $profiles){
        $p=Get-Profile $file.BaseName; $j=[DnikBypass.NativeJob]::new(); $child=$null
        try {
            $a=@($p.Arguments)+@('--dry-run'); $cmd=(Quote-Argument $Engine)+' '+(($a|ForEach-Object{Quote-Argument $_})-join ' ')
            $child=$j.Start($Engine,$cmd,$Root,(Join-Path $Logs ($p.Id+'-validate.out.log')),(Join-Path $Logs ($p.Id+'-validate.err.log')))
            if(-not $child.WaitForExit(10000)){throw ('Validation timeout: '+$p.Id)}
            $results+=[pscustomobject]@{Profile=$p.Id;ExitCode=$child.ExitCode;Valid=($child.ExitCode -eq 0)}
        } finally {$j.Dispose();if($child){$child.Dispose()}}
    }
    $v=[pscustomobject]@{RequestId=$RequestId;CheckedUtc=[DateTime]::UtcNow.ToString('o');EngineVerified=$true;Valid=(@($results|Where-Object{-not $_.Valid}).Count -eq 0);Profiles=$results}
    $name=if($OnlyProfile){'validation-'+$OnlyProfile+'.json'}else{'validation.json'}
    Write-JsonAtomic $v (Join-Path $StateDir $name); $v
}
function Invoke-Worker {
    $lock=Open-SessionMutex; if(-not $lock){throw 'Another managed session is active'}
    $s=$null; $job=$null; $child=$null
    try {
        $previous=Read-Session; if($previous -and (Matches-Process $previous.Worker)){throw 'Existing worker is active'}
        Recover-Stale; Verify-Engine; $p=Get-Profile $Mode; Add-JobRuntime
        $validation=Invoke-Validation -OnlyProfile $Mode
        if(-not $validation.Valid){throw ('Chosen profile failed dry-run; original zapret was left untouched. See '+$p.Id+'-validate.err.log')}
        $baseline=Snapshot-Zapret
        $other=@(Get-Process -Name winws -ErrorAction SilentlyContinue|Where-Object{$_.Id -ne $baseline.ProcessId})
        if($other.Count){throw 'An unmanaged winws process is running; close it yourself before starting this package'}
        $s=[pscustomobject]@{Version=1;Root=$Root;SessionId=[guid]::NewGuid().ToString('N');Profile=$p.Id;Phase='Starting';Worker=(Identity (Get-Process -Id $PID));Child=$null;Watch=$null;OriginalZapret=$baseline;Owner=$null;UpdatedUtc='';Error=$null;RestoreError=$null;RecoveryComplete=$false}
        if($OwnerPid){$owner=Get-Process -Id $OwnerPid; if($OwnerStartTicks -and $owner.StartTime.ToUniversalTime().Ticks -ne $OwnerStartTicks){throw 'Owner process identity changed'}; $s.Owner=Identity $owner}
        Save-Session $s
        $watch=Start-Self 'Watch' $p.Id -Nonce $s.SessionId; $s.Watch=Identity $watch; Save-Session $s
        if($baseline.WasRunning){
            $old=Get-Process -Id $baseline.ProcessId -ErrorAction SilentlyContinue
            Stop-Service -Name zapret; (Get-Service zapret).WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))
            if($old -and -not $old.WaitForExit(10000)){throw 'Original zapret process did not exit'}
        }
        if(@(Get-Process -Name winws -ErrorAction SilentlyContinue).Count){throw 'A second winws process appeared; startup cancelled'}
        $job=[DnikBypass.NativeJob]::new()
        $cmd=(Quote-Argument $Engine)+' '+(($p.Arguments|ForEach-Object{Quote-Argument $_})-join ' ')
        $child=$job.Start($Engine,$cmd,$Root,(Join-Path $Logs ('engine-'+$s.SessionId+'.out.log')),(Join-Path $Logs ('engine-'+$s.SessionId+'.err.log')))
        $s.Child=Identity $child; Save-Session $s
        if($child.WaitForExit(1000)){throw ('Engine exited during startup: '+$child.ExitCode)}
        $s.Phase='Running'; Save-Session $s
        while(-not $child.WaitForExit(500)){
            if($s.Owner -and -not (Matches-Process $s.Owner)){break}
            if(Test-Path -LiteralPath $StopFile){try{$request=Get-Content -LiteralPath $StopFile -Encoding UTF8 -Raw|ConvertFrom-Json;if($request.SessionId -eq $s.SessionId){break}}catch{}}
            $legacy=Get-Service -Name zapret -ErrorAction SilentlyContinue
            if($legacy -and $legacy.Status -eq 'Running'){throw 'Original zapret was started externally; managed engine stopped to avoid overlap'}
            if(@(Get-Process -Name winws -ErrorAction SilentlyContinue|Where-Object{$_.Id -ne $s.Child.Pid}).Count){throw 'Another standalone winws appeared; managed engine stopped to avoid overlap'}
        }
        if($child.HasExited){throw ('Engine exited unexpectedly: '+$child.ExitCode)}
    } catch {if($s){$s.Error=$_.Exception.Message}else{throw}}
    finally {
        if($s){
            try {$s.Phase='Stopping';Save-Session $s}catch{}
            try {Stop-OwnedChild $s; if($job){$job.Dispose();$job=$null}; Restore-Zapret $s;$s.RecoveryComplete=$true;$s.Phase=if($s.Error){'Error'}else{'Stopped'}}
            catch {$s.RestoreError=$_.Exception.Message;$s.Phase='RecoveryFailed'}
            finally {if($job){$job.Dispose()};try{Save-Session $s}catch{}}
        } elseif($job){$job.Dispose()}
        if($child){$child.Dispose()}; Close-Mutex $lock
    }
}
function Invoke-Watch {
    if(-not (Is-Admin)){throw 'Watch requires an already elevated worker'}
    $s=Read-Session; if(-not $s -or $s.SessionId -ne $SessionId){return}
    while(Matches-Process $s.Worker){Start-Sleep -Milliseconds 750}
    $lock=Open-SessionMutex 30000; if(-not $lock){return}
    try {Recover-Stale $SessionId} finally {Close-Mutex $lock}
}
function Invoke-Stop {
    $s=Read-Session; if(-not $s){return Get-Status}
    if(-not (Matches-Process $s.Worker)){ $lock=Open-SessionMutex 15000;if(-not $lock){throw 'Session is busy'};try{Recover-Stale}finally{Close-Mutex $lock};return Get-Status }
    Write-JsonAtomic ([pscustomobject]@{SessionId=$s.SessionId;RequestedUtc=[DateTime]::UtcNow.ToString('o')}) $StopFile
    $deadline=[DateTime]::UtcNow.AddSeconds(25)
    while((Matches-Process $s.Worker) -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 250}
    if(Matches-Process $s.Worker){throw 'Worker has not stopped yet; inspect Status and logs, then Recover after it exits'}
    Get-Status
}
function Invoke-Start {
    $null=Get-Profile $Mode; Verify-Engine
    $s=Read-Session
    if($s -and (Matches-Process $s.Worker)){
        if($s.Profile -eq $Mode){return Get-Status}
        Write-JsonAtomic ([pscustomobject]@{SessionId=$s.SessionId;RequestedUtc=[DateTime]::UtcNow.ToString('o')}) $StopFile
        $until=[DateTime]::UtcNow.AddSeconds(25)
        while((Matches-Process $s.Worker) -and [DateTime]::UtcNow -lt $until){Start-Sleep -Milliseconds 250}
        if(Matches-Process $s.Worker){throw 'Current profile did not stop; no second engine was started'}
    }
    $p=Start-Self 'Run' $Mode; $deadline=[DateTime]::UtcNow.AddSeconds(20)
    do {Start-Sleep -Milliseconds 250;$s=Read-Session;if($s -and $s.Worker.Pid -eq $p.Id -and $s.Phase -ne 'Starting'){return Get-Status};if($p.HasExited){break}}while([DateTime]::UtcNow -lt $deadline)
    if($s -and $s.Worker.Pid -eq $p.Id){return Get-Status}
    $failure=Join-Path $StateDir ('start-'+$p.Id+'.error.json')
    if(Test-Path -LiteralPath $failure){$details=Get-Content -LiteralPath $failure -Encoding UTF8 -Raw|ConvertFrom-Json;throw $details.Error}
    throw 'Worker did not create a session; inspect logs or run Recover before retrying'
}
function Write-Result($Value) {
    if(-not $Human){$Value|ConvertTo-Json -Depth 12;return}
    if($Value.PSObject.Properties['Valid']){
        foreach($entry in $Value.Profiles){Write-Host ($entry.Profile+': '+$(if($entry.Valid){'проверка пройдена'}else{'ошибка параметров'}))}
        Write-Host 'Проверка параметров не подтверждает доступность сайтов.';return
    }
    $names=@{Running='Обход включён';Starting='Запускается';Stopping='Останавливается';Stopped='Обход выключен';Recovered='Восстановление завершено';Error='Ошибка';RecoveryFailed='Не удалось завершить восстановление'}
    if($names.ContainsKey([string]$Value.Phase)){Write-Host $names[[string]$Value.Phase]}else{Write-Host $Value.Phase}
    if($Value.Active -and $Value.Profile){try{$label=(Get-Profile $Value.Profile).Name}catch{$label=$Value.Profile};Write-Host ('Режим: '+$label)}
    if($Value.Error){Write-Host ('Причина: '+$Value.Error) -ForegroundColor Red}
    if($Value.RestoreError){Write-Host ('Восстановление: '+$Value.RestoreError) -ForegroundColor Red}
}
function Invoke-Menu {
    while($true){
        Write-Host '';Write-Host 'Dnik Bypass' -ForegroundColor Cyan
        Write-Host '1  Включить / выбрать режим'
        Write-Host '2  Выключить'
        Write-Host '3  Состояние'
        Write-Host '4  Проверить файлы и режимы'
        Write-Host '5  Восстановить прежний zapret после сбоя'
        Write-Host '0  Выключить и выйти'
        switch(Read-Host 'Выбор'){
            '1' {
                $choices=@('balanced','youtube-tcp','split','simple-fake','auto-tls','quic-fragment')
                for($index=0;$index -lt $choices.Count;$index++){$candidate=Get-Profile $choices[$index];Write-Host (([string]($index+1))+'. '+$candidate.Name)}
                $selection=Read-Host 'Номер режима [5]';if(-not $selection){$selection='5'}
                $number=0;if(-not [int]::TryParse($selection,[ref]$number) -or $number -lt 1 -or $number -gt $choices.Count){Write-Host 'Введи номер из списка.';break}
                & $Self -Action Start -Profile $choices[$number-1] -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human
            }
            '2' {& $Self -Action Stop -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human}
            '3' {& $Self -Action Status -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human}
            '4' {& $Self -Action Validate -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human}
            '5' {& $Self -Action Recover -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human}
            '0' {& $Self -Action Stop -RuntimeRoot $RuntimeRoot -ControlRoot $ControlRoot -Human;return}
        }
    }
}
try {
    if($Action -eq 'Stop' -and -not (Is-Admin)){
        $active=Read-Session
        if($active -and (Matches-Process $active.Worker)){
            if(-not (Test-Path -LiteralPath $ControlStateDir)){[IO.Directory]::CreateDirectory($ControlStateDir)|Out-Null}
            $result=Invoke-Stop
            if($null -ne $result){Write-Result $result}
            exit 0
        }
    }
    if((Is-Admin) -and $Action -ne 'Status'){foreach($d in @($StateDir,$Logs)){if(-not (Test-Path -LiteralPath $d)){[IO.Directory]::CreateDirectory($d)|Out-Null}}}
    if($Action -in @('Run','Validate','Recover','Stop') -and -not (Is-Admin)){
        if($Action -eq 'Run'){Write-Result (Invoke-Start);exit 0}
        if(-not $RequestId){$RequestId=[guid]::NewGuid().ToString('N')}
        $null=Start-Self $Action $Mode -Wait
        if($Action -eq 'Validate'){$result=Get-Content -LiteralPath (Join-Path $StateDir 'validation.json') -Encoding UTF8 -Raw|ConvertFrom-Json;if($result.RequestId -ne $RequestId){throw 'Validation did not finish; no current result'};Write-Result $result}
        else {Write-Result (Get-Status)}
        exit 0
    }
    $result=switch($Action){
        'Start' {Invoke-Start}
        'Run' {Invoke-Worker;Get-Status}
        'Stop' {Invoke-Stop}
        'Status' {Get-Status}
        'Validate' {Invoke-Validation}
        'Recover' {$m=Open-SessionMutex 15000;if(-not $m){throw 'A managed session is active'};try{Recover-Stale}finally{Close-Mutex $m};Get-Status}
        'Watch' {Invoke-Watch}
        'Menu' {Invoke-Menu}
    }
    if($null -ne $result){Write-Result $result;if($Action -ne 'Status' -and ($result.Phase -in @('Error','RecoveryFailed') -or ($result.PSObject.Properties['Valid'] -and -not $result.Valid))){exit 1}}
} catch {
    $failure=[pscustomobject]@{Phase='Error';Active=$false;Error=$_.Exception.Message;Action=$Action;Profile=$Mode;WorkerPid=$PID;UpdatedUtc=[DateTime]::UtcNow.ToString('o')}
    if($Action -eq 'Run'){try{Write-JsonAtomic $failure (Join-Path $StateDir ('start-'+$PID+'.error.json'));Write-JsonAtomic $failure (Join-Path $StateDir 'last-error.json')}catch{}}
    Write-Result $failure
    exit 1
}
