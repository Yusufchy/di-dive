$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$v=New-Object System.Speech.Synthesis.SpeechSynthesizer
$f=Join-Path $env:TEMP ('voice-'+[guid]::NewGuid().ToString()+'.wav')
try {$v.SetOutputToWaveFile($f);$v.Speak('Please open calculator');$v.SetOutputToNull();node "$PSScriptRoot\audit-speech.cjs" $f}finally{$v.Dispose();if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}}
