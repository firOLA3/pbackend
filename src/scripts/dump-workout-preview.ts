import fs from 'fs';

const filePath = 'C:/Users/Olaoluwa/.gemini/antigravity/brain/50bb20fb-bb37-40c9-821d-4fb907f41bb3/.system_generated/steps/308/output.txt';
const text = fs.readFileSync(filePath, 'utf8');

function inspectFrame(id: string) {
  const match = new RegExp(`\\[FRAME\\]\\s+\"([^\"]+)\"\\s+#${id}`, 'g').exec(text);
  if (!match) return;
  const nextMatch = /\[FRAME\]\s+\"([^\"]+)\"\s+#[0-9:]+/g;
  nextMatch.lastIndex = match.index + 1;
  const n = nextMatch.exec(text);
  const chunk = text.slice(match.index, n ? n.index : match.index + 8000);
  console.log(`\n--- FRAME #${id} ---`);
  console.log(chunk);
}

inspectFrame('2341:722');
