import { defineConfig } from 'vite';

// Native app shell (Electron/Capacitor) ships only the viewer; web intro pages stay in the repo but are not built.
export default defineConfig({
  base: './',
  // video.html, metro.html, tuner.html: the desktop app's pop-out windows
  build: { rollupOptions: { input: { main: 'index.html', video: 'video.html', metro: 'metro.html', tuner: 'tuner.html' } } },
});
