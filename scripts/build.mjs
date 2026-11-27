import { copyFile, mkdir } from 'node:fs/promises';

const studyGuide = new URL('../한능검-시대별-학습표.html', import.meta.url);
const output = new URL('../dist/', import.meta.url);

await mkdir(output, { recursive: true });
await Promise.all([
  copyFile(studyGuide, new URL('index.html', output)),
  copyFile(studyGuide, new URL('한능검-시대별-학습표.html', output)),
]);
