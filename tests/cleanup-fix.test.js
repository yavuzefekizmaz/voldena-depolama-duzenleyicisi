'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const CleanupEngine = require('../src/cleanup-engine');
const {AuditHistory} = require('../src/services/audit');

test('Windows Temp cleanup removes only old snapshot candidates and protects other Windows files', async t => {
  const root = await fs.promises.mkdtemp(path.join(os.homedir(), '.voldena-temp-test-'));
  const previous = process.env.SystemRoot;
  process.env.SystemRoot = path.join(root, 'Windows');
  t.after(async () => {
    process.env.SystemRoot = previous;
    assert.equal(path.dirname(root), os.homedir());
    assert(path.basename(root).startsWith('.voldena-temp-test-'));
    await fs.promises.rm(root, {recursive:true, force:true});
  });
  const temp = path.join(process.env.SystemRoot, 'Temp');
  await fs.promises.mkdir(temp, {recursive:true});
  const old = path.join(temp, 'old.tmp');
  const recent = path.join(temp, 'active.tmp');
  const outside = path.join(process.env.SystemRoot, 'system.txt');
  for (const file of [old, recent, outside]) await fs.promises.writeFile(file, 'fixture');
  const date = new Date(Date.now() - 2 * 86400000);
  await fs.promises.utimes(old, date, date);
  const engine = new CleanupEngine({audit:new AuditHistory(path.join(root, 'audit'))});
  engine.getDefinitions = async () => [{id:'windows_temp', title:'Windows Temp', group:'safe', autoClean:true, minimumAgeDays:1, paths:[temp]}];
  const scan = await engine.scanAllRecommendations();
  assert.equal(scan.categories[0].totalFiles, 1);
  const result = await engine.cleanCategories(['windows_temp'], [outside], false);
  assert.equal(result.deletedFiles, 1, JSON.stringify(result.errors));
  assert.equal(await fs.promises.readFile(recent, 'utf8'), 'fixture');
  assert.equal(await fs.promises.readFile(outside, 'utf8'), 'fixture');
  await assert.rejects(fs.promises.stat(old), {code:'ENOENT'});
});

test('cleanup definitions include Windows Temp, local Temp, NVIDIA legacy cache and explicit age limits', async () => {
  const definitions = await new CleanupEngine().getDefinitions();
  assert.equal(definitions.find(def => def.id === 'windows_temp').minimumAgeDays, 1);
  assert(definitions.find(def => def.id === 'user_temp').paths.some(root => /Temp$/i.test(root)));
  assert(definitions.find(def => def.id === 'd3d_shader').paths.some(root => /NVIDIA Corporation[\\/]NV_Cache$/i.test(root)));
});

test('a locked cache file is skipped while remaining files are cleaned', async t => {
  const root = await fs.promises.mkdtemp(path.join(os.homedir(), '.voldena-temp-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), os.homedir());
    assert(path.basename(root).startsWith('.voldena-temp-test-'));
    await fs.promises.rm(root, {recursive:true, force:true});
  });
  const cache = path.join(root, 'cache');
  await fs.promises.mkdir(cache);
  const date = new Date(Date.now() - 2 * 86400000);
  for(const name of ['locked.tmp','available.tmp']){
    const file=path.join(cache,name);
    await fs.promises.writeFile(file,'fixture');
    await fs.promises.utimes(file,date,date);
  }
  const engine = new CleanupEngine({audit:new AuditHistory(path.join(root,'audit'))});
  engine.getDefinitions=async()=>[{id:'test',title:'cache',group:'safe',autoClean:true,minimumAgeDays:1,paths:[cache]}];
  await engine.scanAllRecommendations();
  const result=await engine.cleanCategories(['test'],[],true,async file=>{
    if(path.basename(file)==='locked.tmp')throw Object.assign(new Error('Fixture file in use'),{code:'EBUSY'});
    await fs.promises.unlink(file);
  });
  assert.equal(result.deletedFiles,1);
  assert.equal(result.skippedCount,1);
  assert.equal(result.failedCount,0);
  assert.equal(await fs.promises.readFile(path.join(cache,'locked.tmp'),'utf8'),'fixture');
});
