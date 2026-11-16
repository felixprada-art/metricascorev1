import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

/**
 * Configuración oficial de Vite para EPIC Gestión de Métricas:
 *   - Pre-empaqueta explícitamente las dependencias activas (`optimizeDeps.include`)
 *     evitando recargas incrementales en caliente o colisiones con cachés antiguos
 *     de paquetes retirados (como `three`).
 */
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    // Evita que el navegador retenga bundles viejos en desarrollo: cada F5 sirve el código vigente.
    headers: {
      'Cache-Control': 'no-store'
    }
  },
  optimizeDeps: {
    include: [
      'vue',
      'vue-router',
      'pinia',
      'lucide-vue-next',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
      'firebase/functions',
      'comlink',
      'lodash-es',
      'lz-string',
      'papaparse',
      'chart.js',
      'vue-chartjs',
      'apexcharts',
      'vue3-apexcharts',
      'echarts/core',
      'echarts/charts',
      'echarts/components',
      'echarts/features',
      'echarts/renderers',
      'vue-echarts'
    ]
  }
})

