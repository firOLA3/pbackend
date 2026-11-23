import fs from 'fs';

const filePath = 'C:/Users/Olaoluwa/.gemini/antigravity/brain/50bb20fb-bb37-40c9-821d-4fb907f41bb3/.system_generated/steps/308/output.txt';
const text = fs.readFileSync(filePath, 'utf8');

const targetFrames = ['2333:724', '2341:580', '2341:722', '2342:1253'];

for (const targetId of targetFrames) {
  console.log(`\n=================== FRAME #${targetId} ===================`);
  const frameRegex = new RegExp(`\\[FRAME\\]\\s+\"([^\"]+)\"\\s+#${targetId}`, 'g');
  const match = frameRegex.exec(text);
  if (!match) continue;
  const startIndex = match.index;
  const nextFrameRegex = /\[FRAME\]\s+\"([^\"]+)\"\s+#[0-9:]+/g;
  nextFrameRegex.lastIndex = startIndex + 1;
  const nextMatch = nextFrameRegex.exec(text);
  const endIndex = nextMatch ? nextMatch.index : text.length;

  const frameContent = text.slice(startIndex, endIndex);
  const textMatches = Array.from(frameContent.matchAll(/text=\"([^\"]+)\"/g)).map(m => m[1]);
  console.log('ALL TEXTS:', textMatches);
}
