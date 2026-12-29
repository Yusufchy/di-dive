$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$dir=New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
try {
 $words=@('open calculator','please open notepad','open chrome','show downloads','scroll down','scroll up','list windows','stop','open gmail','check microphone')
 foreach($speed in @(-3,-1,0,2,4)){
  $voice.Rate=$speed
  for($i=0;$i -lt $words.Count;$i++){
   $voice.SetOutputToWaveFile((Join-Path $dir.FullName "$speed-$i.wav"))
   $voice.Speak($words[$i])
   $voice.SetOutputToNull()
  }
 }
 python "$PSScriptRoot\audit-vad.py" $dir.FullName
} finally {
 $voice.Dispose()
 Get-ChildItem -LiteralPath $dir.FullName -File -Filter '*.wav' | Remove-Item
 Remove-Item -LiteralPath $dir.FullName
}
