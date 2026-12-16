import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** 宿主自己的打包配置：SDK 的四个包都来自 node_modules，没有任何路径别名。 */
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
});
