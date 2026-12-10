// Writes a few Claude Code conversation files, so the conversation list has something to show.
// They are files only: nothing is sent anywhere. One of them, alice's, is listed by the
// stand-in `claude agents` as running in the background.
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = os.homedir();
const convs = [
  { id: '5f0c3a1e-8d2b-4c7e-9a61-2b7f4d9e0c11', cwd: `${home}/projects/my-app`, title: 'Fix the race condition in the job queue', ago: 0.2, bg: true },
  { id: '0b9e6d42-1f3a-4e88-8c2d-7a5b3c1e9f20', cwd: `${home}/projects/my-app`, title: 'Add retries to the payment webhook', ago: 26 },
  { id: '9a7c2e5b-3d4f-4b1a-a6e8-1c0d2f3b4a59', cwd: `${home}/projects/api-server`, title: 'When should an API return 409 instead of 400?', ago: 5 },
  { id: 'c3e1b8f7-6a2d-4f9c-b0e4-5d7a9c2e1b36', cwd: `${home}/projects/docs-site`, title: 'Release notes for docs 2.0', ago: 50 },
];
for (const c of convs) {
  fs.mkdirSync(c.cwd, { recursive: true });
  const dir = path.join(home, '.claude', 'projects', c.cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const line = o => JSON.stringify(o);
  const file = path.join(dir, c.id + '.jsonl');
  fs.writeFileSync(file, [
    line({ type: 'user', cwd: c.cwd, gitBranch: 'main', sessionId: c.id, message: { role: 'user', content: c.title } }),
    line({ type: 'assistant', cwd: c.cwd, gitBranch: 'main', sessionId: c.id, message: { role: 'assistant', content: [{ type: 'text', text: 'Sure. '.repeat(400) }] } }),
    line({ type: 'ai-title', aiTitle: c.title }),
  ].join('\n') + '\n');
  const t = new Date(Date.now() - c.ago * 3600 * 1000);
  fs.utimesSync(file, t, t);
}
const bg = convs.filter(c => c.bg).map(c => ({ id: c.id.slice(0, 8), sessionId: c.id, kind: 'background', name: c.title, state: 'done', cwd: c.cwd }));
fs.writeFileSync('/tmp/demo-bg.json', JSON.stringify(bg));

// Codex conversations of the "work" profile, in its own CODEX_HOME, as Codex writes them.
const work = path.join(process.env.AGENTSEAT_HOME, 'codex', 'profile-work');
const codexConvs = [
  { id: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a70', cwd: `${home}/projects/my-app`, title: 'Write tests for the invoice exporter', ago: 1 },
  { id: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a71', cwd: `${home}/projects/my-app`, title: 'Why is the CI cache missing on main?', ago: 30 },
  { id: '019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a72', cwd: `${home}/projects/api-server`, title: 'Rate limit the public search endpoint', ago: 8 },
];
for (const c of codexConvs) {
  const day = path.join(work, 'sessions', '2026', '12', '10');
  fs.mkdirSync(day, { recursive: true });
  const file = path.join(day, `rollout-2026-12-10T09-00-00-${c.id}.jsonl`);
  fs.writeFileSync(file, [
    { type: 'session_meta', payload: { id: c.id, cwd: c.cwd, source: 'cli', git: { branch: 'main' } } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: c.title }] } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'On it. '.repeat(300) }] } },
  ].map(o => JSON.stringify(o)).join('\n') + '\n');
  const t = new Date(Date.now() - c.ago * 3600 * 1000);
  fs.utimesSync(file, t, t);
}
