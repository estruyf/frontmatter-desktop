// A stand-in for `claude -p --output-format=stream-json`: one run answers one message.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.358 (Claude Code)');
  process.exit(0);
}
if (args.includes('--old')) {
  console.error("error: unknown option '--restricted'");
  process.exit(1);
}
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const say = (text) => {
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent_tool_use_id: null });
  out({ type: 'assistant', message: { content: [{ type: 'text', text }] }, parent_tool_use_id: null });
};
const result = (more = {}) => out({ type: 'result', subtype: 'success', is_error: false, result: '', ...more });

let prompt = '';
for await (const chunk of process.stdin) {
  prompt += chunk;
}
// The conversation: how many messages it had, kept between runs as the real one does.
const known = option('resume');
const memory = (id) => join(tmpdir(), `fake-claude-${id}`);
if (known && !existsSync(memory(known))) {
  result({ is_error: true, subtype: 'error_during_execution', result: undefined, errors: [`No conversation found with session ID: ${known}`] });
  process.exit(1);
}
const count = known ? Number(readFileSync(memory(known), 'utf8')) + 1 : 1;
if (known || option('session-id')) {
  writeFileSync(memory(known ?? option('session-id')), String(count));
}
out({ type: 'system', subtype: 'init' });

let calls = 0;
async function tool(name, input) {
  const { url, headers } = JSON.parse(readFileSync(option('mcp-config'), 'utf8')).mcpServers.frontmatter;
  const ask = async (method, params) => (await (await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++calls, method, params }) })).json()).result;
  const id = `call-${count}-${calls}`;
  await ask('initialize', { protocolVersion: '2025-06-18' });
  if (!(await ask('tools/list')).tools.some((t) => t.name === name)) {
    throw new Error(`No tool ${name}`);
  }
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: `mcp__frontmatter__${name}`, input }] }, parent_tool_use_id: null });
  const answer = await ask('tools/call', { name, arguments: input });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: answer.isError, content: answer.content }] }, parent_tool_use_id: null });
  return answer.content[0].text;
}

const line = prompt.trim().split('\n').at(-1);
const edit = /^edit (\S+): (.+) => (.+)$/.exec(line);
if (args.includes('--signed-out')) {
  result({ is_error: true, result: 'Not logged in · Please run /login' });
  process.exit(1);
} else if (edit) {
  say(await tool('edit_file', { path: edit[1], old_text: edit[2], new_text: edit[3] }));
} else if (line.startsWith('read ')) {
  say(`[${await tool('read_file', { path: line.slice(5) })}]`);
} else if (line === 'args') {
  say(JSON.stringify(args));
} else if (line === 'count') {
  say(`message ${count}`);
} else if (line === 'hang') {
  say('busy');
  await new Promise((r) => setTimeout(r, 60_000));
} else {
  say('["Not saved yet"]');
}
result();
