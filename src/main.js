import { enforceEnvironmentHygieneOnBoot } from './infrastructure/storage/clientSessionHygiene.js'
import { flushStaleDerivedCachesOnBoot } from './infrastructure/storage/cacheVersion.js'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './presentation/router/index.js'
import './style.css'

// Garantizar limpieza automática de localStorage/sessionStorage si cambió el entorno
// (p. ej. de desarrollo local a producción en Firebase Hosting) antes de hidratar Pinia.
enforceEnvironmentHygieneOnBoot()

// Flush automático de cachés DERIVADAS (métricas pre-calculadas, órdenes/filtros residuales) si cambió
// `CACHE_VERSION`. Conserva portafolios, sprints y las tareas crudas: todo lo derivado se recalcula.
flushStaleDerivedCachesOnBoot()

const app = createApp(App)

app.use(createPinia())
app.use(router)

app.mount('#app')

