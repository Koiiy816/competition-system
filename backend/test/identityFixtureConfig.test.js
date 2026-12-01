const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { createFixture } = require('./identityFixture');

const withConnectionProbe = async callback => {
  const keys = ['TEST_MONGO_PORT', 'JWT_SECRET', 'JWT_EXPIRE', 'NODE_ENV'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalConnect = mongoose.connect;
  const urls = [];
  const sentinel = new Error('Connection intercepted; no real database was accessed');
  mongoose.connect = async uri => { urls.push(uri); throw sentinel; };
  try { await callback(urls, sentinel); } finally {
    mongoose.connect = originalConnect;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
  }
};

test('使用本地27017或默认27188时始终新建独立测试库，不使用业务数据库名称', async () => {
  await withConnectionProbe(async (urls, sentinel) => {
    delete process.env.TEST_MONGO_PORT;
    await assert.rejects(createFixture(), error => error === sentinel);
    process.env.TEST_MONGO_PORT = '27017';
    await assert.rejects(createFixture(), error => error === sentinel);
    await assert.rejects(createFixture(), error => error === sentinel);
    assert.match(urls[0], /^mongodb:\/\/127\.0\.0\.1:27188\/athlete_identity_test_[a-f0-9]{32}$/);
    assert.match(urls[1], /^mongodb:\/\/127\.0\.0\.1:27017\/athlete_identity_test_[a-f0-9]{32}$/);
    assert.notEqual(urls[1], urls[2], '每次运行使用不同测试库');
    assert.ok(urls.every(uri => !uri.includes('competition_system')));
  });
});

test('无效数据库端口在建立连接前被拒绝', async () => {
  await withConnectionProbe(async urls => {
    for (const value of ['0', '-1', '65536', '27017.5', 'not-a-port']) {
      process.env.TEST_MONGO_PORT = value;
      await assert.rejects(createFixture(), /TEST_MONGO_PORT/);
    }
    assert.equal(urls.length, 0);
  });
});
