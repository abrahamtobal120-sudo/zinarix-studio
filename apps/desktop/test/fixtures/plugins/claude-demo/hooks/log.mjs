// PostToolUse hook of the demo plugin: appends the tool and file to plugin-hook.log in the project.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const ev = JSON.parse(input);
  const file = ev.tool_input?.file_path ?? ev.tool_input?.path ?? '';
  const line = `${ev.tool_name} ${file} root=${process.env.CLAUDE_PLUGIN_ROOT ?? ''}\n`;
  appendFileSync(join(process.env.CLAUDE_PROJECT_DIR ?? '.', 'plugin-hook.log'), line);
});
