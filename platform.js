(function () {
  /* ==========================================================================
     1. COFRE TRIPLO DE PROGRESSO (LocalStorage + IndexedDB + Capacitor + Cloud)
     Garante que o progresso, códigos salvos, XP e perfil sobrevivam a updates
     de APK, limpeza de cache do WebView e troca de aparelho.
     ========================================================================== */
  const MissCodeVault = {
    DB_NAME: 'MissCodePersistentVault',
    STORE_NAME: 'kv_backup',
    FILE_NAME: 'misscode_progress_vault.json',
    _db: null,
    _syncTimer: null,

    openDB() {
      return new Promise((resolve) => {
        if (this._db) return resolve(this._db);
        if (!window.indexedDB) return resolve(null);
        const req = indexedDB.open(this.DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.STORE_NAME)) {
            db.createObjectStore(this.STORE_NAME);
          }
        };
        req.onsuccess = () => {
          this._db = req.result;
          resolve(this._db);
        };
        req.onerror = () => resolve(null);
      });
    },

    collectAllLocalData() {
      const dump = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) dump[k] = localStorage.getItem(k);
      }
      return dump;
    },

    async persistSnapshot() {
      const dump = this.collectAllLocalData();
      const payload = JSON.stringify({
        updatedAt: Date.now(),
        data: dump
      });

      // Camada 1: IndexedDB
      try {
        const db = await this.openDB();
        if (db) {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put(payload, 'full_snapshot');
        }
      } catch (_) {}

      // Camada 2: Armazenamento Nativo Capacitor (SharedPreferences / UserDefaults)
      try {
        if (window.Capacitor?.Plugins?.Preferences) {
          await window.Capacitor.Plugins.Preferences.set({
            key: 'misscode_vault_v1',
            value: payload
          });
        }
      } catch (_) {}

      // Camada 3: Arquivo JSON no sistema de arquivos do aparelho
      try {
        if (window.Capacitor?.Plugins?.Filesystem) {
          await window.Capacitor.Plugins.Filesystem.writeFile({
            path: this.FILE_NAME,
            data: payload,
            directory: 'DATA',
            encoding: 'utf8'
          });
        }
      } catch (_) {}

      // Camada 4: Sincronização automática na Nuvem (Firebase Firestore se logado)
      clearTimeout(this._syncTimer);
      this._syncTimer = setTimeout(() => this.syncToCloud(dump), 1500);
    },

    async syncToCloud(dump) {
      try {
        const auth = window.firebase?.auth?.();
        const user = auth && auth.currentUser;
        if (!user || !window.firebase?.firestore) return;
        await window.firebase.firestore()
          .collection('users')
          .doc(user.uid)
          .set({
            misscodeVault: dump,
            updatedAt: Date.now()
          }, { merge: true });
      } catch (_) {}
    },

    async pullFromCloud(user) {
      try {
        if (!user || !window.firebase?.firestore) return false;
        const doc = await window.firebase.firestore().collection('users').doc(user.uid).get();
        if (doc.exists && doc.data()?.misscodeVault) {
          const cloudData = doc.data().misscodeVault;
          let restored = false;
          Object.entries(cloudData).forEach(([k, v]) => {
            if (typeof v === 'string' && localStorage.getItem(k) !== v) {
              localStorage.setItem(k, v);
              restored = true;
            }
          });
          if (restored) {
            await this.persistSnapshot();
            return true;
          }
        }
      } catch (_) {}
      return false;
    },

    async restoreIfEmpty() {
      const hasProgress = Object.keys(this.collectAllLocalData()).some(k =>
        k.includes('missia') || k.includes('misscode') || k.includes('saved') || k.includes('xp')
      );
      if (hasProgress) {
        this.persistSnapshot();
        return false;
      }

      let rawSnapshot = null;

      // Tenta recuperar do Native Preferences
      try {
        if (window.Capacitor?.Plugins?.Preferences) {
          const res = await window.Capacitor.Plugins.Preferences.get({ key: 'misscode_vault_v1' });
          if (res && res.value) rawSnapshot = res.value;
        }
      } catch (_) {}

      // Tenta recuperar do Native Filesystem
      if (!rawSnapshot) {
        try {
          if (window.Capacitor?.Plugins?.Filesystem) {
            const file = await window.Capacitor.Plugins.Filesystem.readFile({
              path: this.FILE_NAME,
              directory: 'DATA',
              encoding: 'utf8'
            });
            if (file && file.data) rawSnapshot = file.data;
          }
        } catch (_) {}
      }

      // Tenta recuperar do IndexedDB
      if (!rawSnapshot) {
        try {
          const db = await this.openDB();
          if (db) {
            rawSnapshot = await new Promise((resolve) => {
              const tx = db.transaction(this.STORE_NAME, 'readonly');
              const req = tx.objectStore(this.STORE_NAME).get('full_snapshot');
              req.onsuccess = () => resolve(req.result || null);
              req.onerror = () => resolve(null);
            });
          }
        } catch (_) {}
      }

      if (rawSnapshot) {
        try {
          const parsed = JSON.parse(rawSnapshot);
          if (parsed && parsed.data) {
            Object.entries(parsed.data).forEach(([k, v]) => {
              if (typeof v === 'string') localStorage.setItem(k, v);
            });
            return true;
          }
        } catch (_) {}
      }
      return false;
    },

    exportBackupFile() {
      const payload = JSON.stringify({
        app: 'MissCode',
        exportedAt: new Date().toISOString(),
        data: this.collectAllLocalData()
      }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `misscode_progresso_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    },

    importBackupFile() {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
          try {
            const parsed = JSON.parse(ev.target.result);
            const data = parsed.data || parsed;
            Object.entries(data).forEach(([k, v]) => {
              if (typeof v === 'string') localStorage.setItem(k, v);
            });
            await this.persistSnapshot();
            window.location.reload();
          } catch (_) {
            alert('Arquivo de backup inválido.');
          }
        };
        reader.readAsText(file);
      };
      input.click();
    },

    installHook() {
      const origSet = localStorage.setItem.bind(localStorage);
      const origRemove = localStorage.removeItem.bind(localStorage);
      localStorage.setItem = (k, v) => {
        origSet(k, v);
        this.persistSnapshot();
      };
      localStorage.removeItem = (k) => {
        origRemove(k);
        this.persistSnapshot();
      };
      window.addEventListener('pagehide', () => this.persistSnapshot());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.persistSnapshot();
      });
    }
  };

  window.MissCodeVault = MissCodeVault;
  MissCodeVault.installHook();
  MissCodeVault.restoreIfEmpty().then((restored) => {
    if (restored && !sessionStorage.getItem('misscode_reloaded_vault')) {
      sessionStorage.setItem('misscode_reloaded_vault', '1');
      window.location.reload();
    }
  });

  /* ==========================================================================
     2. SEPARAÇÃO DE AMBIENTES (Web vs Android vs iOS)
     ========================================================================== */
  function detectPlatformEnv() {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get('env');
    if (forced === 'web' || forced === 'android' || forced === 'ios') return forced;

    if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function') {
      const capPlat = window.Capacitor.getPlatform();
      if (capPlat === 'ios') return 'ios';
      if (capPlat === 'android') return 'android';
    }

    const ua = navigator.userAgent || '';
    const isSmallScreen = window.innerWidth <= 900;
    if (/iPhone|iPad|iPod/i.test(ua) && (isSmallScreen || window.navigator.standalone)) return 'ios';
    if (/Android/i.test(ua) && isSmallScreen) return 'android';
    if (isSmallScreen) return 'android';
    return 'web';
  }

  let currentEnv = detectPlatformEnv();

  function applyEnvClass() {
    currentEnv = detectPlatformEnv();
    document.body.classList.remove('env-web', 'env-android', 'env-ios');
    document.body.classList.add('env-' + currentEnv);
    document.documentElement.dataset.env = currentEnv;
  }

  function isMobileEnv() {
    return currentEnv === 'android' || currentEnv === 'ios';
  }

  function closeAllSheets() {
    const projSheet = document.getElementById('mobile-tools-sheet');
    const langSheet = document.getElementById('mobile-lang-sheet');
    if (projSheet) projSheet.classList.remove('is-open');
    if (langSheet) langSheet.classList.remove('is-open');
  }

  function setMobileTab(tab) {
    document.body.dataset.mobileTab = tab;
    document.querySelectorAll('.mb-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    const chatWin = document.getElementById('floating-chat-window');
    if (chatWin) {
      if (tab === 'ai') {
        chatWin.hidden = false;
        chatWin.classList.remove('is-hidden');
        chatWin.style.display = 'flex';
      } else {
        chatWin.hidden = true;
        chatWin.classList.add('is-hidden');
        chatWin.style.display = 'none';
      }
    }

    if (tab === 'preview') {
      const refreshBtn = document.getElementById('btn-refresh-preview');
      if (refreshBtn) refreshBtn.click();
    }
  }

  function syncMobileContextChip() {
    const chip = document.getElementById('mobile-proj-chip');
    const langInd = document.getElementById('top-lang-indicator');
    const promptSel = document.getElementById('prompt-select');
    if (!chip) return;
    const langName = langInd ? langInd.textContent.replace(':', '').trim() : 'HTML5';
    const projOpt = promptSel && promptSel.options[promptSel.selectedIndex];
    const projLabel = projOpt ? projOpt.textContent.split('—')[0].trim() : '1';
    chip.textContent = langName + ' • ' + projLabel + ' ▾';
  }

  function syncLangSheetSelection() {
    const localeSel = document.getElementById('ui-locale-select');
    const currentLoc = localeSel ? localeSel.value : 'pt';
    document.querySelectorAll('.mobile-lang-opt').forEach(btn => {
      const active = btn.dataset.locale === currentLoc;
      btn.classList.toggle('active', active);
      const check = btn.querySelector('.lang-check');
      if (check) check.textContent = active ? '✓' : '';
    });
  }

  function initMobileWorkspace() {
    if (!isMobileEnv()) return;

    const topbarLeft = document.querySelector('.topbar-left');
    const topbarActions = document.querySelector('.topbar-actions');
    const appShell = document.getElementById('app-shell');
    const editorWrapper = document.querySelector('.editor-wrapper');
    const codeEditor = document.getElementById('code-editor');

    // 1. Pílula do Projeto (abre APENAS seleção de projeto e ações do projeto)
    if (topbarLeft && !document.getElementById('mobile-proj-chip')) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.id = 'mobile-proj-chip';
      chip.className = 'mobile-proj-chip';
      chip.textContent = 'HTML5 • 1 ▾';
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        const projSheet = document.getElementById('mobile-tools-sheet');
        const langSheet = document.getElementById('mobile-lang-sheet');
        if (langSheet) langSheet.classList.remove('is-open');
        if (projSheet) projSheet.classList.toggle('is-open');
      });
      topbarLeft.appendChild(chip);
    }

    // 2. Botão 3 Pontinhos (abre EXCLUSIVAMENTE o seletor de Idioma do app)
    if (topbarActions && !document.getElementById('mobile-more-btn')) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.id = 'mobile-more-btn';
      moreBtn.className = 'glass-btn mobile-more-btn';
      moreBtn.textContent = '⋯';
      moreBtn.setAttribute('aria-label', 'Idioma da Interface');
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        syncLangSheetSelection();
        const langSheet = document.getElementById('mobile-lang-sheet');
        const projSheet = document.getElementById('mobile-tools-sheet');
        if (projSheet) projSheet.classList.remove('is-open');
        if (langSheet) langSheet.classList.toggle('is-open');
      });
      topbarActions.insertBefore(moreBtn, topbarActions.firstChild);
    }

    // Sheet 1: Projetos & Backup
    if (!document.getElementById('mobile-tools-sheet')) {
      const sheet = document.createElement('div');
      sheet.id = 'mobile-tools-sheet';
      sheet.className = 'mobile-tools-sheet';
      sheet.innerHTML = `
        <div style="font-size:0.78rem;font-weight:700;color:#38bdf8;">Escolher Projeto & Salvar</div>
        <div id="mobile-select-slot"></div>
        <div class="mobile-tools-grid">
          <button type="button" class="glass-btn" data-proxy="btn-save-project">💾 Salvar Projeto</button>
          <button type="button" class="glass-btn primary-btn" data-proxy="btn-export-html">⬇️ Baixar .HTML</button>
          <button type="button" class="glass-btn" id="mb-vault-export">🛡️ Backup Progresso</button>
          <button type="button" class="glass-btn" id="mb-vault-import">📂 Restaurar Backup</button>
        </div>
      `;
      document.body.appendChild(sheet);

      const promptSel = document.getElementById('prompt-select');
      const slot = document.getElementById('mobile-select-slot');
      if (promptSel && slot) {
        promptSel.style.width = '100%';
        slot.appendChild(promptSel);
        promptSel.addEventListener('change', () => {
          syncMobileContextChip();
          sheet.classList.remove('is-open');
          setMobileTab('editor');
        });
      }

      sheet.querySelectorAll('[data-proxy]').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = document.getElementById(btn.dataset.proxy);
          if (target) target.click();
          sheet.classList.remove('is-open');
        });
      });

      document.getElementById('mb-vault-export').addEventListener('click', () => {
        sheet.classList.remove('is-open');
        MissCodeVault.exportBackupFile();
      });

      document.getElementById('mb-vault-import').addEventListener('click', () => {
        sheet.classList.remove('is-open');
        MissCodeVault.importBackupFile();
      });
    }

    // Sheet 2: Idioma (acionado pelos 3 pontinhos)
    if (!document.getElementById('mobile-lang-sheet')) {
      const langSheet = document.createElement('div');
      langSheet.id = 'mobile-lang-sheet';
      langSheet.className = 'mobile-tools-sheet';
      langSheet.innerHTML = `
        <div style="font-size:0.78rem;font-weight:700;color:#38bdf8;">🌐 Idioma da Interface</div>
        <div class="mobile-lang-options">
          <button type="button" class="mobile-lang-opt active" data-locale="pt">
            <span>🇧🇷 Português (Brasil)</span><span class="lang-check">✓</span>
          </button>
          <button type="button" class="mobile-lang-opt" data-locale="en">
            <span>🇺🇸 English (US)</span><span class="lang-check"></span>
          </button>
          <button type="button" class="mobile-lang-opt" data-locale="es">
            <span>🇪🇸 Español</span><span class="lang-check"></span>
          </button>
        </div>
      `;
      document.body.appendChild(langSheet);

      langSheet.querySelectorAll('.mobile-lang-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const localeSel = document.getElementById('ui-locale-select');
          if (localeSel) {
            localeSel.value = btn.dataset.locale;
            localeSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          syncLangSheetSelection();
          langSheet.classList.remove('is-open');
        });
      });
    }

    document.addEventListener('click', (e) => {
      const projSheet = document.getElementById('mobile-tools-sheet');
      const langSheet = document.getElementById('mobile-lang-sheet');
      if (projSheet && !projSheet.contains(e.target) && e.target.id !== 'mobile-proj-chip') {
        projSheet.classList.remove('is-open');
      }
      if (langSheet && !langSheet.contains(e.target) && e.target.id !== 'mobile-more-btn') {
        langSheet.classList.remove('is-open');
      }
    });

    // Barra rápida de símbolos no Editor
    if (editorWrapper && codeEditor && !document.getElementById('mobile-quick-keys')) {
      const bar = document.createElement('div');
      bar.id = 'mobile-quick-keys';
      bar.className = 'mobile-quick-keys';
      const keys = ['{', '}', '(', ')', ';', '=', '<>', 'Tab'];
      keys.forEach(k => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = k;
        b.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const ins = k === 'Tab' ? '  ' : k;
          const start = codeEditor.selectionStart || 0;
          const end = codeEditor.selectionEnd || 0;
          codeEditor.value = codeEditor.value.slice(0, start) + ins + codeEditor.value.slice(end);
          codeEditor.selectionStart = codeEditor.selectionEnd = start + ins.length;
          codeEditor.dispatchEvent(new Event('input', { bubbles: true }));
        });
        bar.appendChild(b);
      });

      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'mq-run';
      runBtn.textContent = '▶';
      runBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        codeEditor.blur();
        setMobileTab('preview');
      });
      bar.appendChild(runBtn);

      const tokenWrap = editorWrapper.querySelector('.token-bar-wrap');
      editorWrapper.insertBefore(bar, tokenWrap || null);
    }

    // Barra de navegação inferior
    if (appShell && !document.getElementById('mobile-bottom-nav')) {
      const nav = document.createElement('nav');
      nav.id = 'mobile-bottom-nav';
      nav.className = 'mobile-bottom-nav';
      nav.innerHTML = `
        <button type="button" class="mb-nav-btn" data-tab="langs"><span class="mb-ico">📚</span><span>Linguagens</span></button>
        <button type="button" class="mb-nav-btn active" data-tab="editor"><span class="mb-ico">💻</span><span>Editor</span></button>
        <button type="button" class="mb-nav-btn" data-tab="preview"><span class="mb-ico">📱</span><span>Preview</span></button>
        <button type="button" class="mb-nav-btn" data-tab="ai"><span class="mb-ico">🤖</span><span>MissIA</span></button>
      `;
      appShell.appendChild(nav);

      nav.querySelectorAll('.mb-nav-btn').forEach(btn => {
        btn.addEventListener('click', () => setMobileTab(btn.dataset.tab));
      });
    }

    const langList = document.getElementById('language-buttons-list');
    if (langList) {
      langList.addEventListener('click', (e) => {
        if (e.target.closest('button')) {
          setTimeout(() => {
            syncMobileContextChip();
            setMobileTab('editor');
          }, 60);
        }
      });
    }

    const closeChat = document.getElementById('btn-close-chat');
    if (closeChat) {
      closeChat.addEventListener('click', () => setMobileTab('editor'));
    }

    if (codeEditor) {
      codeEditor.addEventListener('focus', () => document.body.classList.add('kb-active'));
      codeEditor.addEventListener('blur', () => setTimeout(() => document.body.classList.remove('kb-active'), 140));
    }

    if (window.visualViewport) {
      const initialH = window.innerHeight;
      window.visualViewport.addEventListener('resize', () => {
        const kbOpen = window.visualViewport.height < initialH * 0.76;
        document.body.classList.toggle('kb-active', kbOpen);
      });
    }

    if (currentEnv === 'android' && window.Capacitor?.Plugins?.App) {
      window.Capacitor.Plugins.App.addListener('backButton', () => {
        closeAllSheets();
        const activeTab = document.body.dataset.mobileTab || 'editor';
        if (activeTab !== 'editor') setMobileTab('editor');
      });
    }

    syncMobileContextChip();
    syncLangSheetSelection();
    setMobileTab('editor');
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyEnvClass();
    initMobileWorkspace();
    setTimeout(syncMobileContextChip, 450);

    // Sincronização automática na nuvem ao conectar conta Firebase
    setTimeout(() => {
      if (window.firebase?.auth) {
        window.firebase.auth().onAuthStateChanged(async (user) => {
          if (user) {
            const updatedFromCloud = await MissCodeVault.pullFromCloud(user);
            if (updatedFromCloud) window.location.reload();
          }
        });
      }
    }, 1000);
  });

  window.addEventListener('resize', () => {
    const prev = currentEnv;
    applyEnvClass();
    if (prev !== currentEnv && isMobileEnv()) initMobileWorkspace();
  });
})();
