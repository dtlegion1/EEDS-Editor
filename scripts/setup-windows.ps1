# Sets up the optional local AI helper for EEDS Editor on Windows.
# Does not download secrets. Model files are fetched by the tools themselves on first use.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (Test-Path (Join-Path $Root "sidecar")) {
  $Sidecar = Join-Path $Root "sidecar"
} else {
  $Sidecar = Join-Path (Split-Path -Parent $Root) "sidecar"
}

Write-Host "EEDS Editor helper setup"
Write-Host "Sidecar folder: $Sidecar"

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
  Write-Host "Python 3.12 was not found. Install it from https://www.python.org/downloads/windows/ and enable Add python.exe to PATH."
  exit 1
}

$venv = Join-Path $Sidecar ".venv"
if (-not (Test-Path $venv)) {
  python -m venv $venv
}
$pip = Join-Path $venv "Scripts\pip.exe"
& $pip install --upgrade pip
& $pip install -r (Join-Path $Sidecar "requirements.txt")
& $pip install "auto-editor>=24.0.0"
Write-Host "Core helper packages installed (faster-whisper, PySceneDetect, auto-editor)."
Write-Host "Optional face tracking, stable-ts, and MediaPipe: & $pip install -r $(Join-Path $Sidecar 'requirements-optional.txt')"
Write-Host "Optional WhisperX, ClipsAI, and pycaps are listed in requirements-optional.txt."
Write-Host "Optional local LLM: install Ollama from https://ollama.com and run: ollama pull llama3.2:3b"
Write-Host "The first transcription downloads the Whisper model. After that, transcription works offline."
