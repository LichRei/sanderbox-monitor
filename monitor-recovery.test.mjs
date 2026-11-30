import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function run(state, fail) {
  const child = spawnSync(process.execPath, ['--import', './fixtures/offline-monitor.mjs', 'monitor.mjs'], {
    cwd: new URL('./', import.meta.url), encoding: 'utf8', timeout: 15000,
    env: {
      API_ID: '1', API_HASH: 'fixture', TG_SESSION: 'fixture', INGEST_SECRET: 'fixture',
      SANDERBOX_URL: 'https://monitor.invalid', FIXTURE_STATE: JSON.stringify(state), FIXTURE_FAIL: fail ? '1' : '0',
    },
  });
  assert.ifError(child.error);
  const line = child.stdout.split('\n').find(line => line.startsWith('fixture='));
  assert.ok(line, child.stderr);
  return { ...JSON.parse(line.slice(8)), status: child.status, errors: child.stderr };
}

test('retoma mensagem com dois itens após 522 e reserva ativa, pelo ponto de entrada do monitor', () => {
  const first = run({ checkpoint: 10, offers: [] }, true);
  const keys = ['@fixture/12/0', '@fixture/12/1'];
  assert.equal(first.status, 1);
  assert.equal(first.state.checkpoint, 11);
  assert.deepEqual(first.attempts, [...keys, keys[1]]);
  assert.match(first.errors, /ingest mensagem 12 item 1: HTTP 522/);
  assert.match(first.errors, /ingest mensagem 12 item 1: HTTP 409/);
  assert.doesNotMatch(first.errors, /Fixture privada|amzn\.to/);

  const next = run(first.state, false);
  assert.equal(next.status, 0);
  assert.equal(next.state.checkpoint, 12);
  assert.deepEqual(next.attempts, [keys[1]]);
  assert.deepEqual(next.state.offers, keys);
  for (const result of [first, next]) {
    assert.deepEqual(result.metrics, [{ source_id: 'source', total_mensagens: 1 }]);
  }
});


test('mantém o processamento seguro quando a consulta de confirmações está indisponível', () => {
  const first = run({ checkpoint: 10, offers: [], lookupFailure: true }, true);
  const next = run(first.state, false);
  assert.equal(next.status, 0);
  assert.equal(next.state.checkpoint, 12);
  assert.deepEqual(next.attempts, ['@fixture/12/0', '@fixture/12/1']);
  assert.equal(next.state.offers.length, 2);
});

test('retoma também um item pendente antes de um índice já confirmado', () => {
  const next = run({ checkpoint: 11, offers: ['@fixture/12/1'], confirmed: ['@fixture/12/1'] }, false);
  assert.equal(next.status, 0);
  assert.deepEqual(next.attempts, ['@fixture/12/0']);
  assert.equal(next.state.checkpoint, 12);
});

test('aguarda a reserva e conclui a mensagem na mesma rodada sem repetir o primeiro item', () => {
  const res = run({ checkpoint: 10, offers: [], advertiseLease: true, releaseClaim: true }, true);
  assert.equal(res.status, 0);
  assert.equal(res.state.checkpoint, 12);
  assert.deepEqual(res.attempts, ['@fixture/12/0', '@fixture/12/1', '@fixture/12/1', '@fixture/12/1']);
  assert.equal(res.state.offers.length, 2);
});

test('uma reserva que continua ativa após a espera ainda gera alerta e preserva o marcador', () => {
  const res = run({ checkpoint: 10, offers: [], advertiseLease: true }, true);
  assert.equal(res.status, 1);
  assert.equal(res.state.checkpoint, 11);
  assert.match(res.errors, /Erro após aguardar a reserva/);
  assert.equal(res.attempts.length, 4);
});
