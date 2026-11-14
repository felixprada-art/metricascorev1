// Read-only inspection of Backend sprints in Firestore
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: "AIzaSyDpIobSilYVvlVYvZ4bG9yyIlY_xpCjy8M",
  authDomain: "metricasv2.firebaseapp.com",
  projectId: "metricasv2",
  storageBucket: "metricasv2.firebasestorage.app",
  messagingSenderId: "307909653801",
  appId: "1:307909653801:web:4b436ca5db3bfd9f217338"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function inspectBackendSprints() {
  console.log('--- Consultando squads ---');
  const squadsSnap = await getDocs(collection(db, 'squads'));
  const squads = [];
  squadsSnap.forEach(d => squads.push({ id: d.id, ...d.data() }));
  console.log('Squads encontrados:', squads.map(s => ({ id: s.id, name: s.name, key: s.key })));

  console.log('\n--- Consultando sprints ---');
  const sprintsSnap = await getDocs(collection(db, 'sprints'));
  const sprints = [];
  sprintsSnap.forEach(d => sprints.push({ id: d.id, ...d.data() }));
  console.log(`Total sprints en Firestore: ${sprints.length}`);

  const backendSprints = sprints.filter(s => {
    const sName = (s.name || s.sprintName || '').toLowerCase();
    const pId = (s.productId || s.squadId || '').toLowerCase();
    return sName.includes('backend') || pId.includes('backend');
  });

  console.log(`Sprints de Backend: ${backendSprints.length}`);
  for (const s of backendSprints) {
    console.log(`\n========================================`);
    console.log(`Sprint ID: ${s.id}`);
    console.log(`Nombre: ${s.name || s.sprintName}`);
    console.log(`Producto: ${s.productId || s.squadId}`);
    console.log(`Fecha inicio: ${s.startDate} | Fecha fin: ${s.endDate}`);
    console.log(`Keys en doc:`, Object.keys(s));
    
    // Si tiene metrics o kpis
    if (s.metrics) {
      console.log('Metrics keys:', Object.keys(s.metrics));
    }
  }

  // Revisar si hay sprint_datasets o sprint_tasks
  const datasetsSnap = await getDocs(collection(db, 'sprint_datasets'));
  console.log(`\nTotal docs en sprint_datasets: ${datasetsSnap.size}`);
  datasetsSnap.forEach(d => {
    const data = d.data();
    console.log(`Dataset ID: ${d.id} | sprintId: ${data.sprintId} | totalRows: ${data.totalRows || (data.rows ? data.rows.length : 'N/A')}`);
  });

  process.exit(0);
}

inspectBackendSprints().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
