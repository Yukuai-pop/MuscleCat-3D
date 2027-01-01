param([string] $Blender = 'blender', [switch] $Resume, [switch] $ModelOnly)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
function Invoke-CatStage([string] $sceneFile,[string] $scriptName,[string[]] $arguments) {
  $cli=@('-b','--factory-startup','--disable-autoexec')
  if ($sceneFile) { $cli+=$sceneFile }
  $cli+=@('--python-exit-code','1','-P',$scriptName,'--')+$arguments
  & $Blender @cli
  if ($LASTEXITCODE -ne 0) { throw "Blender failed at $scriptName" }
}
try {
  Invoke-CatStage '' 'ginger.py' @('MuscleCat','final','save')
  Invoke-CatStage 'MuscleCat.blend' 'eyes.py' @('MuscleCat-Eyes','save','animate')
  Invoke-CatStage 'MuscleCat-Eyes.blend' 'rig.py' @('MuscleCat-Rig','save')
  $opts=@('render')
  if($Resume){$opts+='--resume'}
  foreach($mode in 'idle','walk','curl'){
    Invoke-CatStage 'MuscleCat-Rig.blend' 'actions.py' @($mode)
    if (!$ModelOnly) {
      $title = $mode.Substring(0,1).ToUpperInvariant()+$mode.Substring(1)
      Invoke-CatStage "MuscleCat-$title.blend" 'render.py' $opts
    }
  }
} finally { Pop-Location }
