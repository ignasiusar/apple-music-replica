# Start FastAPI backend (:8000) and Vite frontend (:5173)
$nodeDir = "$env:LOCALAPPDATA\Programs\nodejs"
if (Test-Path "$nodeDir\node.exe") {
  $env:Path = "$nodeDir;$env:Path"
}

Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd e:\Appmus\backend; python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload"
Set-Location e:\Appmus\frontend
npm run dev
