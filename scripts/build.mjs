import { copyFile, cp, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const studyGuide = new URL('../한능검-시대별-학습표.html', import.meta.url);
const output = new URL('../dist/', import.meta.url);
const require = createRequire(import.meta.url);
const viewerPackage = pathToFileURL(require.resolve('pdfjs-dist/package.json'));
const pdfAssets = new URL('assets/pdf/', output);

await mkdir(pdfAssets, { recursive: true });
await Promise.all([
  copyFile(studyGuide, new URL('index.html', output)),
  copyFile(studyGuide, new URL('한능검-시대별-학습표.html', output)),
  cp(new URL('../assets/', import.meta.url), new URL('assets/', output), { recursive: true }),
  copyFile(new URL('build/pdf.min.mjs', viewerPackage), new URL('pdf.min.mjs', pdfAssets)),
  copyFile(new URL('build/pdf.worker.min.mjs', viewerPackage), new URL('pdf.worker.min.mjs', pdfAssets)),
  copyFile(new URL('LICENSE', viewerPackage), new URL('LICENSE', pdfAssets)),
  ...['cmaps', 'iccs', 'standard_fonts', 'wasm'].map(directory =>
    cp(new URL(directory + '/', viewerPackage), new URL(directory + '/', pdfAssets), { recursive: true })
  ),
]);
