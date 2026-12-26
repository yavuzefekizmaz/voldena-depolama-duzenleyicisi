'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const {DesktopRelocation} = require('./desktop-relocation');

const normalize = value => path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
const inside = (value, root) => normalize(value) === normalize(root) || normalize(value).startsWith(normalize(root) + path.sep);
const protectedNames = /^(?:auth(?:\..*)?|config\.toml|secrets|\.sandbox(?:-.*)?|cap_sid|installation_id|Cookies(?:-journal)?|Login Data(?:-journal)?|Local State|Preferences|Network|Local Storage|Session Storage|.*\.(?:sqlite(?:-wal|-shm)?|db(?:-wal|-shm)?|lock))$/i;

class AIStorage {
  constructor({directory, runner, audit, emit = () => {}, log = () => {}, roots, home = os.homedir()}) {
    this.home = home;
    this.runner = runner;
    this.emit = emit;
    this.log = log;
    this.rootsOverride = roots;
    this.nodes = new Map();
    this.projects = new Map();
    this.threadTitles = new Map();
    this.sessionIds = new Map();
    this.roots = [];
    this.pending = null;
    this.relocation = new DesktopRelocation({directory:path.join(directory, 'ai-storage'), runner, audit, log, emit,
      allowFiles:true, beforeOperation:() => this.assertClosed()});
  }

  async definitions() {
    if (this.rootsOverride) return this.rootsOverride;
    const local = process.env.LOCALAPPDATA || path.join(this.home, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(this.home, 'AppData', 'Roaming');
    const definitions = [
      {path:process.env.CODEX_HOME || path.join(this.home, '.codex'), title:'Codex kullanıcı verileri'},
      {path:path.join(this.home, '.chatgpt'), title:'ChatGPT kullanıcı verileri'},
      {path:path.join(this.home, '.cache', 'codex-runtimes'), title:'Codex çalışma ortamları'},
      {path:path.join(roaming, 'Codex'), title:'Codex masaüstü profili'},
      {path:path.join(roaming, 'ChatGPT'), title:'ChatGPT masaüstü profili'},
      {path:path.join(local, 'OpenAI', 'Codex'), title:'Codex uygulama bileşenleri', managed:true}
    ];
    const packages = path.join(local, 'Packages');
    try {
      for (const entry of await fs.promises.readdir(packages, {withFileTypes:true})) {
        if (entry.isDirectory() && /^OpenAI\.(?:Codex(?:PrimaryRuntime)?|ChatGPT)[_.-]/i.test(entry.name)) {
          definitions.push({path:path.join(packages, entry.name), title:entry.name, managed:true});
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') this.log('ChatGPT/Codex paket konumları okunamadı', error);
    }
    return definitions;
  }

  async assertClosed() {
    const result = await this.runner("$names=@(Get-Process -ErrorAction Stop|Where-Object {$_.ProcessName -match '^(Codex|ChatGPT|codex-app|codex-desktop|codex-tui)$'}|Select-Object -ExpandProperty ProcessName);@{names=$names}|ConvertTo-Json -Compress");
    if (result.names?.length) throw new Error('Taşımadan önce ChatGPT ve Codex uygulamalarını tamamen kapatın.');
  }

  async cacheDefinitions() {
    const roots = await this.definitions();
    const paths = [];
    for (const root of roots) {
      if (root.path === (process.env.CODEX_HOME || path.join(this.home, '.codex'))) paths.push(path.join(root.path, 'cache'), path.join(root.path, 'tmp'));
      if (!root.managed && /^(Codex|ChatGPT)$/i.test(path.basename(root.path))) {
        for (const name of ['Cache', 'Code Cache', 'GPUCache']) paths.push(path.join(root.path, name));
      }
      if (root.managed && /^OpenAI\.(Codex|ChatGPT)[_-]/i.test(path.basename(root.path))) {
        for (const app of ['Codex', 'ChatGPT']) for (const name of ['Cache', 'Code Cache', 'GPUCache']) {
          paths.push(path.join(root.path, 'LocalCache', 'Roaming', app, name));
        }
      }
    }
    return {id:'ai_cache', title:'ChatGPT / Codex eski önbellekleri', group:'recommended', autoClean:false,
      processes:['codex.exe', 'chatgpt.exe'], paths, description:'Uygulamalar kapalıyken 7 günden eski önbellek ve geçici dosyalar. Sohbet, eklenti, proje, hesap ve veritabanı klasörleri bu temizliğe dahil edilmez.'};
  }

  scan() {
    if (!this.pending) this.pending = this.inventory().finally(() => { this.pending = null; });
    return this.pending;
  }

  async inventory() {
    const nodes = new Map();
    const roots = [];
    const errors = [];
    let limited = false;
    this.projects.clear();
    this.sessionIds.clear();
    this.threadTitles.clear();
    const definitions=await this.definitions();
    for(const definition of definitions)if(path.basename(definition.path)==='.codex'||definition.path===process.env.CODEX_HOME)await this.readThreadTitles(definition.path);
    for (const definition of definitions) {
      if (!path.isAbsolute(definition.path) || definition.path.startsWith('\\\\')) continue;
      if (roots.some(root => inside(definition.path, root.path))) continue;
      const stack = [{path:path.resolve(definition.path), parent:null}];
      while (stack.length) {
        if (nodes.size >= 300000) { limited = true; break; }
        const batch = stack.splice(-32);
        await Promise.all(batch.map(async item => {
          try {
            const stats = await fs.promises.lstat(item.path);
            const node = {path:item.path, parent:item.parent, root:definition.path,
              name:item.parent ? path.basename(item.path) : definition.title,
              isDir:stats.isDirectory(), isLink:stats.isSymbolicLink(), size:stats.isDirectory() ? 0 : stats.size,
              mtime:stats.mtimeMs, managed:!!definition.managed, children:[], errors:0};
            nodes.set(normalize(item.path), node);
            if (node.isDir && !node.isLink && path.basename(node.path).toLowerCase()==='node_modules' && !node.managed) {
              const parent=path.dirname(node.path);
              try {
                const packageFile=path.join(parent,'package.json');
                const lockFile=path.join(parent,'package-lock.json');
                const manifest=await fs.promises.lstat(packageFile),lock=await fs.promises.lstat(lockFile);
                if(manifest.isFile()&&!manifest.isSymbolicLink()&&lock.isFile()&&!lock.isSymbolicLink()) node.rebuildCommand='npm ci --prefix "'+parent+'"';
              } catch {}
            }
            if (!node.isDir && !node.isLink && /[\\/](?:sessions|archived_sessions)[\\/]/i.test(node.path) && /\.jsonl$/i.test(node.path)) {
              node.projectHint = await this.readSessionProject(node.path);
            }
            if (!item.parent) roots.push(node);
            else nodes.get(normalize(item.parent))?.children.push(item.path);
            if (node.isDir && !node.isLink) {
              for (const name of await fs.promises.readdir(item.path)) stack.push({path:path.join(item.path, name), parent:item.path});
            }
          } catch (error) {
            if (error.code !== 'ENOENT' && errors.length < 20) errors.push({path:item.path, code:error.code});
            const parent = nodes.get(normalize(item.parent || definition.path));
            if (parent) parent.errors++;
          }
        }));
        this.emit('ai-storage-progress', {files:nodes.size, root:definition.title});
        await new Promise(resolve => setImmediate(resolve));
      }
    }
    for (const node of [...nodes.values()].sort((a,b) => b.path.length - a.path.length)) {
      if (node.parent) {
        const parent = nodes.get(normalize(node.parent));
        if (parent) {
          parent.size += node.size; parent.errors += node.errors;
          if(node.projectHint)parent.projectHint=!parent.projectHint||parent.projectHint===node.projectHint?node.projectHint:'Birden çok proje';
        }
      }
    }
    this.nodes = nodes;
    this.roots = roots;
    this.result = {totalBytes:roots.reduce((sum, node) => sum + node.size, 0), items:roots.map(node => this.present(node)),
      count:nodes.size, errors, limited};
    return this.result;
  }

  present(node) {
    const relative = path.relative(node.root, node.path);
    const parts = relative.split(path.sep);
    const name = node.name.toLowerCase();
    let purpose = node.isDir ? 'ChatGPT/Codex klasörü. Ayrıntıları açarak alt öğeleri inceleyin.' : 'Uygulama dosyası. Görevi dosya adı ve konumundan kesinleştirilemedi.';
    let project = 'Paylaşılan uygulama verisi';
    if (parts.includes('worktrees')) {
      const index = parts.indexOf('worktrees');
      project = parts[index + 2] || 'Codex çalışma ağacı';
      purpose = 'Projenin ayrı çalışma kopyası. Kaynak kod ve kaydedilmemiş çalışmalar içerebilir.';
    } else if (parts.some(part => /^(?:sessions|archived_sessions)$/.test(part))) {
      purpose = 'Sohbet/oturum geçmişi. Proje bilgisi varsa oturum başlığındaki çalışma konumundan okunur.';
      project = 'Oturum bilgisi doğrulanmadı';
    } else if (parts.includes('visualizations')) {
      purpose = 'Sohbette üretilen görsel, belge veya çalışma çıktıları.';
      project = parts.find(part => /^[0-9a-f-]{36}$/i.test(part)) || 'Sohbet çıktıları';
    } else if (/runtime|runtimes/.test(node.path)) {
      purpose = /previous[-.]/i.test(node.path) ? 'Önceki Codex çalışma ortamı sürümü. Otomatik güncelleme için gerekli olabilir.' : 'Codex araçlarının Python, Node ve diğer yerel çalışma bileşenleri.';
    } else if (parts.includes('attachments')) purpose = 'Sohbetlere eklenen orijinal dosyalar. Kullanıcı içeriği barındırır.';
    else if (parts.includes('plugins')) purpose = 'Codex eklentilerinin kodları, sürümleri ve bağımlılıkları.';
    else if (parts.includes('skills')) purpose = 'Kullanıcı becerileri ve çalışma yönergeleri.';
    else if (/cache|gpucache/i.test(name)) purpose = 'Uygulama önbelleği. Uygulama ihtiyaç duyduğunda yeniden oluşturabilir.';
    else if (/\.sqlite(?:-wal|-shm)?$|\.db(?:-wal|-shm)?$/i.test(name)) purpose = 'Canlı uygulama veritabanı veya işlem günlüğü. Tek başına taşınması veri tutarlılığını bozabilir.';
    if (node.projectHint) project = node.projectHint;
    const thread = parts.find(part => /^[0-9a-f-]{36}$/i.test(part))||this.sessionIds.get(normalize(node.path));
    if (thread && this.projects.has(thread)) project = this.projects.get(thread);
    const chat=thread?(this.threadTitles.get(thread)||'Sohbet '+thread):'Ortak veri veya sohbet ilişkisi doğrulanamadı';
    const sensitive = parts.some(part => protectedNames.test(part));
    if (sensitive) purpose = 'Hesap, yapılandırma, koruma veya canlı veritabanı bilgisi. Dosya içeriği görüntülenmez.';
    const canMove = !!relative && !node.managed && !node.isLink && !sensitive && !node.errors;
    let recovery='Görevi ve yeniden oluşturulabilirliği doğrulanmadı';
    if(node.rebuildCommand)recovery='Kilit dosyasıyla yeniden kurulabilir bağımlılıklar. İnternet/özel paket erişimi gerekir. Yerel değişiklikler kaybolabilir.';
    else if(/(?:^|[\\/])(?:Cache|GPUCache|Code Cache|DXCache|GLCache|D3DSCache|cache)(?:[\\/]|$)/i.test(relative))recovery='Önbellek adayı. Yalnız tanımlı güvenli konumlar ve yaş filtresiyle temizlenir.';
    else if(/(?:^|[\\/])(?:sessions|archived_sessions|attachments|visualizations|generated_images|worktrees)(?:[\\/]|$)/i.test(relative))recovery='Kullanıcı/sohbet/proje verisi. Aynı içerik yeniden oluşturulamayabilir, yedekleyin veya taşıyın.';
    else if(/runtime/i.test(node.path))recovery='Çalışma ortamı veya sürüm yedeği. Yeniden indirme/kurulum gerekebilir; otomatik temizlik adayı değildir.';
    if(sensitive)recovery='Hesap veya canlı uygulama verisi. Temizlik ve tekil taşıma koruması var.';
    return {...node, children:undefined, purpose, project, chat,canMove,recovery,canCleanDependencies:!!node.rebuildCommand&&canMove,
      moveNote:canMove ? 'Uygulamalar kapalıyken doğrulanır, eski yol bağlantıyla korunur.' : node.managed ? 'Windows/uygulama tarafından yönetilen kurulum konumu.' : node.isLink ? 'Bağlantı zaten başka konuma yönlendiriyor.' : 'Bu öğeyi tek başına taşımak desteklenmiyor.'};
  }

  async readThreadTitles(root) {
    let handle;
    try {
      const file=path.join(root,'session_index.jsonl');
      const stats=await fs.promises.lstat(file);
      if(!stats.isFile()||stats.isSymbolicLink())return;
      handle=await fs.promises.open(file,'r');
      const buffer=Buffer.alloc(Math.min(stats.size,8*1024*1024));
      const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
      for(const line of buffer.subarray(0,bytesRead).toString('utf8').split('\n')){
        try{
          const record=JSON.parse(line);
          if(typeof record.id==='string'&&/^[0-9a-f-]{36}$/i.test(record.id)&&typeof record.thread_name==='string')this.threadTitles.set(record.id,record.thread_name.slice(0,300));
        }catch{}
      }
    }catch{}finally{await handle?.close();}
  }

  async dependencyDefinition(target) {
    const node=this.nodes.get(normalize(target));
    if(!node||!this.present(node).canCleanDependencies)throw new Error('Kilit dosyasıyla yeniden kurulabilir bir node_modules seçin.');
    const parent=path.dirname(node.path);
    const requiredFiles=[];
    for(const file of ['package.json','package-lock.json']){
      const manifestPath=path.join(parent,file);
      const stats=await fs.promises.lstat(manifestPath);
      if(!stats.isFile()||stats.isSymbolicLink())throw new Error('Paket kilidi değişti. Listeyi yenileyin.');
      requiredFiles.push({path:manifestPath,size:stats.size,mtimeMs:stats.mtimeMs,ctimeMs:stats.ctimeMs,ino:stats.ino,dev:stats.dev});
    }
    const real=await fs.promises.realpath(node.path);
    if(normalize(real)!==normalize(node.path))throw new Error('Bağımlılık klasörü başka konuma yönlendiriliyor.');
    return {id:'ai_dependencies',title:'Seçili node_modules bağımlılıkları',group:'recommended',autoClean:false,minimumAgeDays:0,
      processes:['codex.exe','chatgpt.exe'],paths:[node.path],requiredFiles,description:'Yalnız seçtiğiniz node_modules dosyaları temizlenir. Yeniden kurulum: '+node.rebuildCommand+'. İnternet ve özel paket erişimi gerekebilir. Yerel paket değişiklikleri geri gelmez.'};
  }

  async readSessionProject(target) {
    let handle;
    try {
      handle = await fs.promises.open(target, 'r');
      const buffer = Buffer.alloc(65536);
      const {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
      const firstLine = buffer.subarray(0, bytesRead).toString('utf8').split('\n')[0];
      const metadata = JSON.parse(firstLine);
      if (metadata.type !== 'session_meta' || typeof metadata.payload?.cwd !== 'string') return null;
      if (typeof metadata.payload.id === 'string') {
        this.projects.set(metadata.payload.id, metadata.payload.cwd);
        this.sessionIds.set(normalize(target),metadata.payload.id);
      }
      return metadata.payload.cwd;
    } catch { return null; } finally { await handle?.close(); }
  }

  async children(target, offset = 0, search = '') {
    const node = this.nodes.get(normalize(target));
    if (!node || !node.isDir || node.isLink) throw new Error('Önce listeden bir klasör seçin.');
    const query = String(search).toLocaleLowerCase('tr-TR');
    const children = node.children.map(child => this.nodes.get(normalize(child))).filter(Boolean)
      .filter(child => !query || child.name.toLocaleLowerCase('tr-TR').includes(query)).sort((a,b) => b.size - a.size);
    offset = Math.max(0, Math.floor(Number(offset) || 0));
    const items = children.slice(offset, offset + 100).map(child => this.present(child));
    return {items, total:children.length, hasMore:offset + items.length < children.length, parent:node.parent};
  }

  async plan(target, parent) {
    const node = this.nodes.get(normalize(target));
    if (!node || !this.present(node).canMove) throw new Error('Bu öğe desteklenen taşınabilir listede bulunmuyor.');
    const real = await fs.promises.realpath(target);
    if (normalize(real) !== normalize(target)) throw new Error('Kaynak konum değişti. Listeyi yenileyin.');
    const plan = await this.relocation.plan({name:'ChatGPT / Codex verisi', installLocation:node.path}, parent);
    plan.warnings.unshift('ChatGPT ve Codex tamamen kapalı kalmalıdır. Eski konumda bağlantı korunur; hedef disk uygulama kullanılırken bağlı olmalıdır.');
    return plan;
  }
}

module.exports = {AIStorage};
