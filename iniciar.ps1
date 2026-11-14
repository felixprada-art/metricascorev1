Write-Host "🔄 Sincronizando con GitHub..." -ForegroundColor Cyan
git pull origin main

if (!(Test-Path ".env")) {
    Write-Host "⚠️ ATENCIÓN: Falta el archivo .env." -ForegroundColor Yellow
    Copy-Item ".env.example" ".env"
    notepad.exe ".env"
    Read-Host "Guarda tus llaves en el Bloc de notas y presiona ENTER para continuar"
}

Write-Host "📦 Verificando paquetes..." -ForegroundColor Cyan
npm install

Write-Host "🚀 Levantando servidor..." -ForegroundColor Green
npm run dev
