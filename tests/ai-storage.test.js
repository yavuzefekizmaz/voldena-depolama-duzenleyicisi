'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {AIStorage} = require('../src/services/ai-storage');
const {AuditHistory} = require('../src/services/audit');
const {metadata} = require('../src/services/windows-metadata');
const CleanupEngine = require('../src/cleanup-engine');

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.homedir(), '.voldena-ai-test-'));
  t.after(async () => {
    metadata.dispose();
    assert.equal(path.dirname(root), os.homedir());
    assert(path.basename(root).startsWith('.voldena-ai-test-'));
    await fs.promises.rm(root, {recursive:true, force:true});
  });
  const home = path.join(root, '.codex');
  const target = path.join(root, 'target');
  await fs.promises.mkdir(home);
  await fs.promises.mkdir(target);
  return {root, home, target};
}

function service(f, options = {}) {
  const runner = async script => {
    if (script.includes('New-Item -ItemType')) {
      const payload = JSON.parse(Buffer.from(script.match(/FromBase64String\('([^']+)'\)/)[1], 'base64').toString());
      const type = script.includes('New-Item -ItemType Junction') ? 'junction' : 'file';
      await fs.promises.symlink(payload.destination, payload.source, type);
      return {success:true};
    }
    return {names:[], processes:[], services:[]};
  };
  return new AIStorage({directory:path.join(f.root, 'journal'), audit:new AuditHistory(path.join(f.root, 'audit')),
    runner, home:f.root, roots:[{path:f.home, title:'Test Codex'}], ...options});
}

test('AI inventory lists metadata, protects account/state and associates session cwd without exposing messages', async t => {
  const f = await fixture(t);
  const sessions = path.join(f.home, 'sessions');
  await fs.promises.mkdir(sessions);
  await fs.promises.writeFile(path.join(f.home, 'auth.json'), 'test credential placeholder');
  await fs.promises.writeFile(path.join(f.home, 'state.sqlite'), 'state');
  const id='00000000-0000-4000-8000-000000000001';
  await fs.promises.writeFile(path.join(f.home,'session_index.jsonl'),JSON.stringify({id,thread_name:'Test project chat'})+'\n');
  await fs.promises.writeFile(path.join(sessions, 'rollout.jsonl'), JSON.stringify({type:'session_meta', payload:{id,cwd:'C:\\Projects\\Example'}})+'\n'+JSON.stringify({type:'message',text:'private test message'}));
  const ai = service(f);
  const result = await ai.scan();
  assert(result.totalBytes > 0);
  const rootItems = await ai.children(f.home);
  assert.equal(rootItems.items.find(item => item.name === 'auth.json').canMove, false);
  assert.equal(rootItems.items.find(item => item.name === 'state.sqlite').canMove, false);
  const items = await ai.children(sessions);
  assert.equal(items.items[0].project, 'C:\\Projects\\Example');
  assert.equal(items.items[0].chat, 'Test project chat');
  assert.equal(items.items[0].canMove, true);
  assert(!JSON.stringify(items).includes('private test message'));
  assert(!JSON.stringify(rootItems).includes('test credential placeholder'));
  await assert.rejects(ai.plan(path.join(f.root, 'not-in-inventory'), f.target), /listede/);
});

test('AI moves a file with verified data and an old-path symbolic link', {skip:process.platform !== 'win32'}, async t => {
  const f = await fixture(t);
  const file = path.join(f.home, 'image.png');
  await fs.promises.writeFile(file, 'generated test image');
  const probe = path.join(f.root, 'link-probe');
  try {
    await fs.promises.symlink(file, probe, 'file');
    await fs.promises.unlink(probe);
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('Windows requires an elevated token or Developer Mode for file symbolic links');
    return;
  }
  const ai = service(f);
  await ai.scan();
  const plan = await ai.plan(file, f.target);
  const result = await ai.relocation.execute(plan.id);
  assert.equal(result.success, true);
  assert((await fs.promises.lstat(file)).isSymbolicLink());
  assert.equal(await fs.promises.readFile(file, 'utf8'), 'generated test image');
  assert.equal(await fs.promises.readFile(path.join(f.target, 'image.png'), 'utf8'), 'generated test image');
});

test('AI moves a folder with a junction and blocks changes while Codex is running', {skip:process.platform !== 'win32'}, async t => {
  const f = await fixture(t);
  const folder = path.join(f.home, 'attachments');
  await fs.promises.mkdir(folder);
  await fs.promises.writeFile(path.join(folder, 'test.txt'), 'attachment');
  const ai = service(f);
  await ai.scan();
  const plan = await ai.plan(folder, f.target);
  await ai.relocation.execute(plan.id);
  assert.equal(await fs.promises.readFile(path.join(folder, 'test.txt'), 'utf8'), 'attachment');
  const running = service(f, {runner:async () => ({names:['Codex']})});
  await assert.rejects(running.assertClosed(), /tamamen kapatın/);
});

test('AI file link creation failure restores the original and preserves a verified target', {skip:process.platform !== 'win32'}, async t => {
  const f = await fixture(t);
  const file = path.join(f.home, 'image.png');
  await fs.promises.writeFile(file, 'preserve me');
  const ai = service(f, {runner:async script => {
    if (script.includes('New-Item -ItemType')) throw new Error('test link failure');
    return {names:[], processes:[], services:[]};
  }});
  await ai.scan();
  const plan = await ai.plan(file, f.target);
  await assert.rejects(ai.relocation.execute(plan.id), /test link failure/);
  assert.equal(await fs.promises.readFile(file, 'utf8'), 'preserve me');
  assert.equal((await fs.promises.lstat(file)).isSymbolicLink(), false);
  assert.equal(await fs.promises.readFile(path.join(f.target, 'image.png'), 'utf8'), 'preserve me');
});

test('only explicitly selected lockfile-backed node_modules are cleanable and project sources survive', async t => {
  const f = await fixture(t);
  const project = path.join(f.home, 'worktrees', 'test', 'my-project');
  const dependencies = path.join(project, 'node_modules', 'library');
  await fs.promises.mkdir(dependencies, {recursive:true});
  await fs.promises.writeFile(path.join(project, 'package.json'), '{}');
  await fs.promises.writeFile(path.join(project, 'package-lock.json'), '{}');
  await fs.promises.writeFile(path.join(project, 'source.js'), 'my work');
  await fs.promises.writeFile(path.join(dependencies, 'index.js'), 'reinstallable dependency');
  const ai = service(f);
  await ai.scan();
  const row = (await ai.children(project)).items.find(item => item.name === 'node_modules');
  assert.equal(row.canCleanDependencies, true);
  assert.equal(row.project, 'my-project');
  assert(row.rebuildCommand.startsWith('npm ci --prefix '));
  const definition = await ai.dependencyDefinition(path.dirname(dependencies));
  const engine = new CleanupEngine({audit:new AuditHistory(path.join(f.root, 'cleanup-history'))});
  engine.getDefinitions = async () => [definition];
  engine.runningProcesses = async () => '';
  await engine.scanAllRecommendations();
  const result = await engine.cleanCategories(['ai_dependencies'], [], false);
  assert.equal(result.deletedFiles, 1, JSON.stringify(result.errors));
  assert.equal(await fs.promises.readFile(path.join(project, 'source.js'), 'utf8'), 'my work');
  assert.equal(await fs.promises.readFile(path.join(project, 'package-lock.json'), 'utf8'), '{}');
  await fs.promises.unlink(path.join(project, 'package-lock.json'));
  await ai.scan();
  assert.equal((await ai.children(project)).items.find(item => item.name === 'node_modules').canCleanDependencies, false);
});
