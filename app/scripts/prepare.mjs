// Copies alphaTab runtime files into public/. App icons in public/icons are static (rendered from app-icon.svg).
import { cpSync, mkdirSync } from 'node:fs';

const src = 'node_modules/@coderline/alphatab/dist/';
const out = 'public/alphatab/';
mkdirSync(out + 'font', { recursive: true });
mkdirSync(out + 'soundfont', { recursive: true });
cpSync(src + 'alphaTab.min.js', out + 'alphaTab.min.js');
for (const f of ['Bravura.woff2', 'Bravura.woff', 'Bravura.otf', 'Bravura-OFL.txt']) cpSync(src + 'font/' + f, out + 'font/' + f);
for (const f of ['sonivox.sf2', 'LICENSE']) cpSync(src + 'soundfont/' + f, out + 'soundfont/' + f);
