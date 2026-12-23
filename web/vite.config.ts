import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Smaller copies of every script and style, made once here instead of at every request (services/web/app.ts).
const compress: Plugin = {
	name: 'compress',
	apply: 'build',
	async writeBundle({ dir }) {
		const assets = path.join(dir!, 'assets');
		const files = (await readdir(assets)).filter((name) => /\.(js|css)$/.test(name));
		await Promise.all(files.map(async (name) => {
			const file = path.join(assets, name);
			const content = await readFile(file);
			await writeFile(`${file}.br`, await promisify(brotliCompress)(content));
			await writeFile(`${file}.gz`, await promisify(gzip)(content, { level: 9 }));
		}));
	},
};

export default defineConfig({
	plugins: [react(), tailwindcss(), compress],
	// React, the router and the menus are 590 kB together (170 kB on the way); the charts load later.
	build: { chunkSizeWarningLimit: 700 },
	resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
	// Login and data come from web.ts (`npm run dev:web`), which has to run beside this one.
	server: { port: 5178, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8788', '/auth': 'http://127.0.0.1:8788' } },
});
