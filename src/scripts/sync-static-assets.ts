import fs from 'node:fs';
import path from 'node:path';

const repDbDir = path.resolve(process.cwd(), '../repdb-preview');
const publicDir = path.resolve(process.cwd(), 'public');

const copyDirFiles = (srcDir: string, destDir: string): number => {
  if (!fs.existsSync(srcDir)) {
    return 0;
  }
  fs.mkdirSync(destDir, { recursive: true });
  let copied = 0;

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (!fs.existsSync(destPath)) {
      fs.copyFileSync(srcPath, destPath);
      copied += 1;
    }
  }

  return copied;
};

const run = (): void => {
  if (!fs.existsSync(repDbDir)) {
    console.log('ℹ️ Skipping static asset sync (../repdb-preview not present).');
    return;
  }

  const mappings: Array<[string, string]> = [
    [path.join(repDbDir, 'images', 'classic'), path.join(publicDir, 'exercises', 'classic')],
    [path.join(repDbDir, 'images', 'animations'), path.join(publicDir, 'exercises', 'animations')],
    [path.join(repDbDir, 'exports'), path.join(publicDir, 'exercises', 'exports')],
    [path.join(repDbDir, 'images', 'equipment'), path.join(publicDir, 'equipment')],
    [path.join(repDbDir, 'images', 'muscles'), path.join(publicDir, 'muscles')],
  ];

  let totalCopied = 0;
  for (const [src, dest] of mappings) {
    totalCopied += copyDirFiles(src, dest);
  }

  console.log(`✅ Static exercise assets synced (${totalCopied} files copied to pbackend/public).`);
};

run();
