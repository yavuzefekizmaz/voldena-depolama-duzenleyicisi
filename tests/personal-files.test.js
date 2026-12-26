'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {execFile} = require('child_process');
const {describePath, assertMutable} = require('../src/file-policy');
const {FileOperations, validateDestination} = require('../src/services/file-operations');
const {AuditHistory} = require('../src/services/audit');
const {verifyWindowsSafety} = require('../src/services/windows-metadata');

async function fixture(t) {
  const root = await fs.promises.mkdtemp(path.join(os.homedir(), '.voldena-personal-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), os.homedir());
    assert(path.basename(root).startsWith('.voldena-personal-test-'));
    await fs.promises.rm(root, {recursive:true, force:true});
  });
  return root;
}

test('personal folders named Boot, EFI and Recovery are not Windows folders', () => {
  for (const name of ['Boot', 'EFI', 'Recovery', 'System Volume Information']) {
    const item = describePath(path.join(os.homedir(), 'Documents', name, 'photo.jpg'));
    assert.equal(item.canDelete, true, name);
    assert.equal(item.canMove, true, name);
    assert.equal(item.risk, 'personal', name);
  }
  for (const name of ['Boot', 'EFI', 'Recovery', 'System Volume Information']) {
    assert.equal(describePath('C:\\' + name + '\\photo.jpg').risk, 'protected', name);
  }
});

test('personal source code and extensionless files can be explicitly moved and deleted', async t => {
  const root = await fixture(t);
  for (const name of ['my-script.py', 'my-notes', 'my-configuration.json']) {
    const file = path.join(root, name);
    await fs.promises.writeFile(file, 'personal test data');
    assert.equal((await assertMutable(file, {operation:'delete'})).classification.canDelete, true);
    assert.equal((await assertMutable(file, {operation:'move'})).classification.canMove, true);
    await verifyWindowsSafety(file, 'delete');
    await fs.promises.unlink(file);
    await assert.rejects(fs.promises.stat(file), {code:'ENOENT'});
  }
});

test('Windows, application data, system attributes and drive sources remain protected', () => {
  for (const target of [path.join(process.env.SystemRoot || 'C:\\Windows', 'sample.txt'),
    path.join(os.homedir(), 'AppData', 'Local', 'sample.txt'), 'C:\\']) {
    const item = describePath(target, {isDir:target === 'C:\\'});
    assert.equal(item.canDelete, false);
    assert.equal(item.canMove, false);
  }
  assert.equal(describePath(path.join(os.homedir(), 'photo.jpg'), {attributes:4}).risk, 'protected');
});

test('a System-marked destination accepts a personal file without clearing attributes',
  {skip:process.platform !== 'win32'}, async t => {
    const root = await fixture(t);
    const destination = path.join(root, 'target');
    const source = path.join(root, 'my-script.py');
    await fs.promises.mkdir(destination);
    await fs.promises.writeFile(source, 'print("personal file")');
    const attrib = flag => new Promise((resolve, reject) => {
      execFile('attrib.exe', [flag, destination], {windowsHide:true}, error => error ? reject(error) : resolve());
    });
    await attrib('+s');
    try {
      await assert.rejects(verifyWindowsSafety(destination, 'move'), /sistem özniteliği/);
      assert((await validateDestination(destination)).windows.attributes & 4);
      const operations = new FileOperations({journalPath:path.join(root, 'moves.jsonl'), audit:new AuditHistory(root)});
      const plan = await operations.plan([source], destination);
      const result = await operations.execute(plan.id);
      assert.equal(result.movedCount, 1, JSON.stringify(result.errors));
      assert.equal(await fs.promises.readFile(path.join(destination, 'my-script.py'), 'utf8'), 'print("personal file")');
      assert((await verifyWindowsSafety(destination, 'destination')).attributes & 4);
    } finally {
      await attrib('-s');
    }
  });

test('volume roots can be selected as destinations but Windows folders cannot',
  {skip:process.platform !== 'win32'}, async () => {
    const root = path.parse(os.homedir()).root;
    assert.equal((await validateDestination(root)).directory, root);
    await assert.rejects(validateDestination(process.env.SystemRoot), /Sistem veya uygulama/);
  });
