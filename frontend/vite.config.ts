// Builds the Lifetime Fitness ERP screens into the Frappe app:
//   ../lifetime_fitness/public/ltf/   scripts, styles and brand images (served at /assets/lifetime_fitness/ltf/)
//   ../lifetime_fitness/www/ltf.html  the page Frappe serves at /ltf/... (www/ltf.py signs the user in)
// Run: npm install && npm run build
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(__dirname, '../lifetime_fitness/public/ltf');
const PAGE = path.resolve(__dirname, '../lifetime_fitness/www/ltf.html');

function frappePage(): Plugin {
  return {
    name: 'ltf-frappe-page',
    closeBundle() {
      const html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8')
        // Frappe renders the page with Jinja: hand the session's CSRF token to the app, and whether nobody is
        // signed in (www/ltf.py: then the app shows the sign-in page only)
        .replace('<head>', "<head>\n    <script>window.csrf_token = '{{ csrf_token }}'; window.ltfGuest = {{ 1 if guest else 0 }};</script>");
      fs.writeFileSync(PAGE, html);
    },
  };
}

export default defineConfig({
  base: '/assets/lifetime_fitness/ltf/',
  plugins: [react(), frappePage()],
  build: { outDir: OUT, emptyOutDir: true, chunkSizeWarningLimit: 2600 },
});
