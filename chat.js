// Command line: node chat.js "Your question"
import { chat, stream, info } from './llm.js';

const prompt = process.argv.slice(2).join(' ').trim();
if (!prompt) { console.error('Usage: node chat.js "Your question"'); process.exit(1); }
const messages = [{ role: 'user', content: prompt }];

try {
  if (stream) {
    for await (const part of stream(messages)) {
      if (part.text) process.stdout.write(part.text);
      if (part.done) console.error('\n\n' + JSON.stringify({ ...info(), ...part }));
    }
  } else {
    const r = await chat(messages);
    console.log(r.text);
    console.error('\n' + JSON.stringify({ ...info(), ...r, text: undefined }));
  }
} catch (e) {
  console.error('Error:', e.message);
  process.exit(1);
}
