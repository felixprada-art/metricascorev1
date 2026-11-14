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
      'vue-chartjs'
    ]
  }
})

