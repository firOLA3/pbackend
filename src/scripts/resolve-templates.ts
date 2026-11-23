import fs from 'fs';

const filePath = 'C:/Users/Olaoluwa/.gemini/antigravity/brain/50bb20fb-bb37-40c9-821d-4fb907f41bb3/.system_generated/steps/308/output.txt';
const text = fs.readFileSync(filePath, 'utf8');

const templateIds = ['EL-7da1363e', 'EL-419a2134', 'EL-1c74f026', 'EL-6087f6df', 'EL-66f47c5f', 'EL-f68863e1', 'EL-64b2c81e', 'EL-a7f4214e', 'EL-6f010b10'];

for (const id of templateIds) {
  const m = new RegExp(`TEMPLATE ${id}[^\\n]*\\n([^;]+)`, 'g').exec(text);
  if (m) {
    console.log(`${id}:`, m[0].slice(0, 150));
  } else {
    // search id
    const idx = text.indexOf(id);
    if (idx !== -1) {
      console.log(`FOUND ${id}:`, text.slice(idx, idx + 200));
    }
  }
}
