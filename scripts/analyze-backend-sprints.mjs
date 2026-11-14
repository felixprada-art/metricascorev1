// Decompress and inspect rows for the 3 Backend sprints
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import LZString from 'lz-string';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function loadEnvConfig() {
  const envVars = { ...process.env };
  for (const file of ['.env', '.env.production', '.env.local']) {
    const full = path.resolve(__dirname, '..', file);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const idx = t.indexOf('=');
      envVars[t.slice(0, idx).trim()] = t.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return {
    apiKey: envVars.VITE_FIREBASE_API_KEY,
    authDomain: envVars.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: envVars.VITE_FIREBASE_PROJECT_ID,
    storageBucket: envVars.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: envVars.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: envVars.VITE_FIREBASE_APP_ID
  };
}

const firebaseConfig = loadEnvConfig();

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const sprintIds = ['sprint-mw9gqpws', 'sprint-mw9gr2zm', 'sprint-mw9iebfr'];

async function analyzeBackendSprintData() {
  for (const sId of sprintIds) {
    console.log(`\n=======================================================`);
    console.log(`ANALIZANDO SPRINT: ${sId}`);
    const snap = await getDoc(doc(db, 'sprints', sId));
    if (!snap.exists()) {
      console.log('No existe el doc');
      continue;
    }
    const data = snap.data();
    console.log(`Nombre: ${data.name} | Detected: ${data.detectedSprintName} | Filas declaradas: ${data.rowCount}`);

    if (!data.compressedDatasetBase64) {
      console.log('No tiene compressedDatasetBase64');
      continue;
    }

    const decompressed = LZString.decompressFromBase64(data.compressedDatasetBase64);
    if (!decompressed) {
      console.log('Fallo al descomprimir');
      continue;
    }

    const parsed = JSON.parse(decompressed);
    const rows = Array.isArray(parsed) ? parsed : (parsed.rows || []);
    console.log(`Total filas descomprimidas: ${rows.length}`);

    if (rows.length === 0) continue;

    // Obtener todas las columnas únicas
    const allColumns = new Set();
    rows.forEach(r => Object.keys(r).forEach(k => allColumns.add(k)));
    console.log(`Total columnas en CSV: ${allColumns.size}`);
    
    // Columnas relacionadas con fechas y estados
    const dateColumns = Array.from(allColumns).filter(c => 
      c.toLowerCase().includes('date') || 
      c.toLowerCase().includes('fecha') || 
      c.toLowerCase().includes('time') ||
      c.toLowerCase().includes('created') ||
      c.toLowerCase().includes('updated') ||
      c.toLowerCase().includes('closed') ||
      c.toLowerCase().includes('done')
    );
    console.log('Columnas de FECHA/TIEMPO en este sprint:', dateColumns);

    // Valores distintos de Status
    const statusCounts = {};
    rows.forEach(r => {
      const s = r['Status'] || r.status || 'SIN_STATUS';
      statusCounts[s] = (statusCounts[s] || 0) + 1;
    });
    console.log('Distribución de Status:', statusCounts);

    // Analizar columnas específicas de revisión y QA
    const reviewCols = Array.from(allColumns).filter(c => 
      c.toLowerCase().includes('revis') || 
      c.toLowerCase().includes('mr') || 
      c.toLowerCase().includes('pr') || 
      c.toLowerCase().includes('qa')
    );
    console.log('Columnas relacionadas con Revisión / MR / PR / QA:', reviewCols);

    // Muestra de datos en esas columnas para 5 tareas
    console.log('\nMuestra de 5 tareas con sus fechas y estados:');
    rows.slice(0, 5).forEach((r, idx) => {
      console.log(`--- Tarea ${idx + 1}: [${r['Task ID']}] ${r['Task Name']?.slice(0, 40)} ---`);
      console.log(`  Status: "${r['Status']}"`);
      dateColumns.forEach(dc => {
        if (r[dc]) console.log(`  ${dc}: "${r[dc]}"`);
      });
      reviewCols.forEach(rc => {
        if (r[rc] && !dateColumns.includes(rc)) console.log(`  ${rc}: "${r[rc]}"`);
      });
    });

    // Análisis de si existen timestamps de transición entre estados
    // (ej. ¿Existe "Fecha entrada a Revisión", "Fecha salida de Revisión", etc.?)
    let tasksWithDesFinish = 0;
    let tasksWithDateDone = 0;
    let tasksWithDateClosed = 0;
    let tasksWithStartDate = 0;
    let tasksWithApprover = 0;

    rows.forEach(r => {
      if (r['Fecha de Fin (DES) (date)'] || r['Fecha de Fin (DES)']) tasksWithDesFinish++;
      if (r['Date Done']) tasksWithDateDone++;
      if (r['Date Closed']) tasksWithDateClosed++;
      if (r['Start Date']) tasksWithStartDate++;
      if (r['Aprobador MR (users)']) tasksWithApprover++;
    });

    console.log('\nCobertura de campos clave:');
    console.log(`  Start Date: ${tasksWithStartDate} / ${rows.length} (${Math.round(tasksWithStartDate/rows.length*100)}%)`);
    console.log(`  Fecha de Fin (DES): ${tasksWithDesFinish} / ${rows.length} (${Math.round(tasksWithDesFinish/rows.length*100)}%)`);
    console.log(`  Date Done: ${tasksWithDateDone} / ${rows.length} (${Math.round(tasksWithDateDone/rows.length*100)}%)`);
    console.log(`  Date Closed: ${tasksWithDateClosed} / ${rows.length} (${Math.round(tasksWithDateClosed/rows.length*100)}%)`);
    console.log(`  Aprobador MR: ${tasksWithApprover} / ${rows.length} (${Math.round(tasksWithApprover/rows.length*100)}%)`);
  }

  process.exit(0);
}

analyzeBackendSprintData().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
