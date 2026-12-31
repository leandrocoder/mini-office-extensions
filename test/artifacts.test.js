const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseTranscript, createArtifactIndex } = require('../artifacts/artifact-index');

const line = (o) => JSON.stringify(o);
const use = (id, input) => line({ message: { content: [{ type: 'tool_use', id, name: 'Artifact', input }] } });
const result = (id, timestamp, toolUseResult, text = '') =>
  line({ timestamp, toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });

test('parseTranscript finds publishes and skips lists, errors and assets', () => {
  const text = [
    use('a', { file_path: '/x/report.html', icon: 'report' }),
    result('a', '2026-11-12T15:00:00Z', { url: 'https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk', title: 'Teste do Broto' }),
    use('b', { action: 'list' }),
    result('b', '2026-11-12T15:01:00Z', { artifacts: [{ url: 'https://claude.ai/artifact/XHkfkPCqXy1w86mV5SgtSY' }] }),
    use('c', { action: 'publish', url: 'https://claude.ai/artifact/8XYExBkkswKNV2fDny9HET', file_path: '/g/index.html' }),
    result('c', '2026-11-12T15:02:00Z', 'Error: publish was refused'),
    use('d', { action: 'publish', asset: true, url: 'https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk', file_path: '/x/a.png' }),
    result('d', '2026-11-12T15:03:00Z', { url: 'https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk' }),
    use('e', { file_path: '/y/plano-novo.html' }),
    result('e', '2026-11-12T16:00:00Z', null, 'Published /y/plano-novo.html at https://claude.ai/artifact/AbCdEf123456 (Version 1)'),
  ].join('\n');
  const found = parseTranscript(text);
  assert.deepStrictEqual(
    found.map((f) => [f.url, f.title]),
    [
      ['https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk', 'Teste do Broto'],
      ['https://claude.ai/artifact/AbCdEf123456', 'plano-novo'],
    ],
  );
  assert.strictEqual(found[0].at, Date.parse('2026-11-12T15:00:00Z'));
  assert.deepStrictEqual(parseTranscript('{"type":"user"}'), []);
});

test('index keeps the office and agent the person picked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-artifacts-'));
  const page = path.join(dir, 'resumo.html');
  fs.writeFileSync(page, '<h1>ok</h1>');
  const session = path.join(dir, 's.jsonl');
  fs.writeFileSync(
    session,
    [use('a', { file_path: '/x/r.html' }), result('a', '2026-11-12T15:00:00Z', { url: 'https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk', title: 'Online' })].join('\n'),
  );
  const store = path.join(dir, 'artifacts.json');
  const found = {
    locals: [{ file: page, name: 'resumo.html', at: 1, agentId: 'ana', office: '/a' }],
    sessions: [{ file: session, agentId: 'bia', office: '/a' }],
  };
  const index = createArtifactIndex(store);
  await index.refresh(found);
  assert.deepStrictEqual(index.list('/a').map((i) => i.kind).sort(), ['local', 'online']);

  index.assign('https://claude.ai/artifact/Jj8Pixh825PfST43s8KMFk', { office: '/b', agentId: 'ana' });
  const again = createArtifactIndex(store); // lê do disco
  await again.refresh(found);
  assert.deepStrictEqual(again.list('/a').map((i) => i.kind), ['local']);
  assert.deepStrictEqual(again.list('/b').map((i) => [i.kind, i.agentId, i.name]), [['online', 'ana', 'Online']]);

  // A página local apagada sai; a online fica mesmo sem a sessão.
  await again.refresh({ locals: [], sessions: [] });
  assert.deepStrictEqual(again.list('/a'), []);
  assert.strictEqual(again.list('/b').length, 1);
});

test('refresh reads one session at a time, and once for calls made together', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-artifacts-'));
  const sessions = [1, 2, 3].map((n) => {
    const file = path.join(dir, `${n}.jsonl`);
    fs.writeFileSync(file, [use('a', { file_path: '/x/r.html' }), result('a', '2026-11-12T15:00:00Z', { url: `https://claude.ai/artifact/AbCdEf12345${n}` })].join('\n'));
    return { file, agentId: 'ana', office: '/a' };
  });
  const real = fs.promises.readFile;
  let open = 0;
  let most = 0;
  let reads = 0;
  t.mock.method(fs.promises, 'readFile', async (...args) => {
    reads++;
    most = Math.max(most, ++open);
    try {
      return await real(...args);
    } finally {
      open--;
    }
  });
  const index = createArtifactIndex(path.join(dir, 'artifacts.json'));
  await Promise.all([1, 2, 3].map(() => index.refresh({ sessions })));
  assert.strictEqual(most, 1);
  assert.strictEqual(reads, 3);
  assert.strictEqual(index.list('/a').length, 3);

  // A refresh that fails does not block the next one.
  await assert.rejects(index.refresh({ locals: [null] }));
  await index.refresh({ sessions });
});
