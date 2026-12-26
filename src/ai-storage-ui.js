'use strict';

(() => {
  const view = {loaded:false, busy:false, roots:[], path:null, parent:null, offset:0, hasMore:false};

  async function showFolder(target, offset = 0) {
    view.path = target;
    view.offset = offset;
    $('aiStoragePath').textContent = target;
    try {
      const result = await call('getAIChildren', target, offset, $('aiStorageSearch').value);
      if (view.path !== target || view.offset !== offset) return;
      view.parent = result.parent;
      view.hasMore = result.hasMore;
      $('btnAIUp').disabled = !view.parent;
      $('btnAIPrev').disabled = offset === 0;
      $('btnAINext').disabled = !result.hasMore;
      $('aiStoragePage').textContent = `${number(result.total)} öğe · ${number(offset + (result.items.length ? 1 : 0))}–${number(offset + result.items.length)}`;
      $('aiStorageRows').innerHTML = result.items.map(item => `<tr>
        <td><button class="ai-storage-name" data-ai-folder="${item.isDir && !item.isLink ? esc(item.path) : ''}" ${item.isDir && !item.isLink ? '' : 'disabled'}>${icon({...item, icon:item.isDir ? 'folder' : 'file', risk:'unknown'})}<span>${esc(item.name)}</span></button><small class="ai-storage-location">${esc(item.path)}${item.isLink ? ' · Bağlantı' : ''}</small></td>
        <td class="mono">${bytes(item.size)}</td>
        <td><strong>${esc(item.project)}</strong><p>${esc(item.chat)}</p><p>${esc(item.purpose)}</p><small>${esc(item.moveNote)}</small><p>${esc(item.recovery)}</p>${item.rebuildCommand?`<button class="button small" data-ai-command="${esc(item.rebuildCommand)}">Kurulum komutunu kopyala</button>`:''}</td>
        <td><div class="row-actions"><button class="button small" data-ai-show="${esc(item.path)}">Göster</button><button class="button small" data-ai-move="${esc(item.path)}" ${item.canMove ? '' : 'disabled'}>Taşı</button>${item.canCleanDependencies?`<button class="button small" data-ai-dependencies="${esc(item.path)}">Bağımlılıkları temizle</button>`:''}</div></td>
      </tr>`).join('') || '<tr><td colspan="4">Bu klasörde eşleşen öğe bulunamadı.</td></tr>';
      scheduleNativeIcons();
    } catch (error) { toast(errorMessage(error), 'error'); }
  }

  async function load(force = false) {
    if (view.busy || view.loaded && !force) return;
    view.busy = true;
    $('btnAIRefresh').disabled = true;
    $('aiStorageStatus').textContent = 'ChatGPT / Codex konumları hesaplanıyor…';
    try {
      const result = await call('scanAIStorage');
      view.loaded = true;
      view.roots = result.items;
      $('aiStorageStatus').textContent = `${bytes(result.totalBytes)} dosya boyutu · ${number(result.count)} öğe${result.limited ? ' · Tarama sınırına ulaşıldı' : ''}${result.errors.length ? ` · ${number(result.errors.length)} erişim hatası` : ''}. Bağlantı hedefleri tekrar sayılmaz.`;
      $('aiStorageRoots').innerHTML = result.items.map(item => `<button class="button ai-storage-root" data-ai-folder="${esc(item.path)}"><strong>${esc(item.name)}</strong><span>${bytes(item.size)}</span><small>${esc(item.path)}</small></button>`).join('') || '<p>Bu Windows hesabında erişilebilen ChatGPT/Codex konumu bulunamadı.</p>';
      const selected = view.path && result.items.some(item => key(view.path).startsWith(key(item.path))) ? view.path : result.items[0]?.path;
      if (selected) await showFolder(selected);
    } catch (error) {
      $('aiStorageStatus').textContent = errorMessage(error);
    } finally {
      view.busy = false;
      $('btnAIRefresh').disabled = false;
    }
  }

  async function move(target) {
    try {
      const plan = await call('planAIMove', target);
      if (plan.canceled) return;
      openModal('ChatGPT / Codex verisini taşı', 'TAŞIMA PLANI', `<dl class="details-grid"><dt>Kaynak</dt><dd>${esc(plan.source)}</dd><dt>Hedef</dt><dd>${esc(plan.destination)}</dd><dt>Boyut</dt><dd>${bytes(plan.totalBytes)}</dd></dl><div class="warning-box">${plan.warnings.map(esc).join('<br>')}</div>`, [
        {label:'Vazgeç', click:closeModal},
        {label:'Doğrula ve taşı', className:'primary', click:async () => {
          modalBusy(true);
          $('modalBody').insertAdjacentHTML('beforeend', '<progress id="aiMoveProgress" class="move-progress" value="0" max="100"></progress><p id="aiMoveStatus">Kopya doğrulanıyor…</p><button id="btnAICancel" class="button">Taşımayı durdur</button>');
          $('btnAICancel').onclick = () => call('cancelAIMove').catch(error => toast(errorMessage(error), 'error'));
          try {
            await call('executeAIMove', plan.id);
            modalBusy(false);
            closeModal();
            toast('Veriler taşındı. Eski konum Windows bağlantısıyla korundu.', 'success');
            view.path=null;
            await load(true);
            await loadDrives();
          } catch (error) { modalBusy(false); toast(errorMessage(error), 'error'); }
        }}
      ]);
    } catch (error) { toast(errorMessage(error), 'error'); }
  }

  $('btnAIRefresh').onclick = () => load(true);
  $('btnAIUp').onclick = () => view.parent && showFolder(view.parent);
  $('btnAIPrev').onclick = () => showFolder(view.path, Math.max(0, view.offset - 100));
  $('btnAINext').onclick = () => showFolder(view.path, view.offset + 100);
  $('aiStorageSearch').oninput = debounce(() => view.path && showFolder(view.path));
  $('tab-ai').addEventListener('click', event => {
    const folder = event.target.closest('[data-ai-folder]');
    const show = event.target.closest('[data-ai-show]');
    const relocate = event.target.closest('[data-ai-move]');
    const dependencies=event.target.closest('[data-ai-dependencies]');
    const command=event.target.closest('[data-ai-command]');
    if(command)call('copyToClipboard',command.dataset.aiCommand).then(()=>toast('Kurulum komutu kopyalandı.')).catch(error=>toast(errorMessage(error),'error'));
    if(dependencies)cleanDependencies(dependencies.dataset.aiDependencies);
    if (folder?.dataset.aiFolder) { $('aiStorageSearch').value = ''; showFolder(folder.dataset.aiFolder); }
    if (show) call('showInFolder', show.dataset.aiShow).catch(error => toast(errorMessage(error), 'error'));
    if (relocate) move(relocate.dataset.aiMove);
  });
  async function cleanDependencies(target){
    try{const result=await call('scanCleanups',{dependency:target});const selected=result.categories.filter(category=>category.id==='ai_dependencies'&&category.totalFiles);if(selected.length)confirmCleanup(selected,result.scanId,true);else toast('Bu klasörde güvenle temizlenebilen bağımlılık dosyası bulunamadı.');}catch(error){toast(errorMessage(error),'error');}
  }
  $('btnAIClean').onclick = async () => {
    $('btnAIClean').disabled = true;
    try {
      const result = await call('scanCleanups', {aiOnly:true});
      const candidates = result.categories.filter(category => category.id === 'ai_cache' && category.totalFiles);
      if (candidates.length) confirmCleanup(candidates,result.scanId,true);
      else toast('7 günden eski, güvenli önbellek adayı bulunamadı. Büyük çalışma ortamlarını Taşı ile başka diske alabilirsiniz.');
    } catch (error) { toast(errorMessage(error), 'error'); }
    finally { $('btnAIClean').disabled = false; }
  };
  window.api.onAIStorageProgress?.(data => {
    if (view.busy) $('aiStorageStatus').textContent = `${data.root} · ${number(data.files)} öğe incelendi…`;
  });
  window.api.onProgramMoveProgress?.(data => {
    if ($('aiMoveProgress') && data.totalBytes) $('aiMoveProgress').value = 100 * data.completedBytes / data.totalBytes;
    if ($('aiMoveStatus')) $('aiMoveStatus').textContent = `${bytes(data.completedBytes)} / ${bytes(data.totalBytes)}`;
  });
  window.loadAIStorage = load;
})();
