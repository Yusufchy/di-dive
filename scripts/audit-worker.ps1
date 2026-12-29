$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$v=New-Object System.Speech.Synthesis.SpeechSynthesizer
$files=@()
try{
 foreach($phrase in @('Please open calculator','Open Chrome','Scroll down')){
  $f=Join-Path $env:TEMP ('voice-'+[guid]::NewGuid().ToString()+'.wav')
  $files+=$f
  $v.SetOutputToWaveFile($f);$v.Speak($phrase);$v.SetOutputToNull()
 }
 node "$PSScriptRoot\audit-worker.cjs" @files
}finally{$v.Dispose();foreach($f in $files){if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}}}
