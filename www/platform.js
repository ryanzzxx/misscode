(function () {
  const FB_VER = '10.14.1';
  const RESUME_KEY = '__misscode_resume_point';
  const LAST_CLOUD_TS_KEY = '__misscode_last_cloud_ts';

  function showToast(msg) {
    let el = document.getElementById('mc-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mc-toast';
      el.className = 'mc-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function formatElapsedPt(ts) {
    if (!ts) return 'não salvo na nuvem';
    const diffSec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
    if (diffSec < 60) return 'salvo há ' + diffSec + ' seg';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return 'salvo há ' + diffMin + ' min';
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return 'salvo há ' + diffHr + ' h';
    const diffDays = Math.floor(diffHr / 24);
    return 'salvo há ' + diffDays + ' d';
  }

  const MissCodeVault = {
    DB_NAME: 'MissCodePersistentVault',
    STORE_NAME: 'kv_backup',
    FILE_NAME: 'misscode_progress_vault.json',
    _db: null,
    _fbPromise: null,
    _currentUser: null,
    _lastCloudSavedAt: Number(localStorage.getItem(LAST_CLOUD_TS_KEY) || 0),
    _isSavingCloud: false,

    async getFirebaseHandles() {
      if (this._fbPromise) return this._fbPromise;
      this._fbPromise = (async () => {
        try {
          const authMod = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth.js`);
          const fsMod = await import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-firestore.js`);
          const auth = authMod.getAuth();
          const db = fsMod.getFirestore();
          return { auth, db, authMod, fsMod };
        } catch (_) {
          return null;
        }
      })();
      return this._fbPromise;
    },

    captureCurrentWorkspaceState() {
      try {
        const langInd = document.getElementById('top-lang-indicator');
        const promptSel = document.getElementById('prompt-select');
        const codeEditor = document.getElementById('code-editor');
        const activeLangBtn = document.querySelector('#language-buttons-list button.active, #language-buttons-list button[aria-pressed="true"]');
        const state = {
          langText: langInd ? langInd.textContent.replace(':', '').trim() : '',
          langId: activeLangBtn ? (activeLangBtn.dataset.lang || activeLangBtn.id || activeLangBtn.textContent.trim()) : '',
          projectIndex: promptSel ? promptSel.selectedIndex : 0,
          projectValue: promptSel ? promptSel.value : '',
          editorCode: codeEditor ? codeEditor.value : '',
          cursorPos: codeEditor ? (codeEditor.selectionStart || 0) : 0,
          scrollTop: codeEditor ? codeEditor.scrollTop : 0,
          savedAt: Date.now()
        };
        localStorage.setItem(RESUME_KEY, JSON.stringify(state));
      } catch (_) {}
    },

    applyResumeState() {
      try {
        const raw = localStorage.getItem(RESUME_KEY);
        if (!raw) return;
        const state = JSON.parse(raw);
        if (!state) return;

        const langBtns = Array.from(document.querySelectorAll('#language-buttons-list button'));
        if (langBtns.length && (state.langText || state.langId)) {
          const match = langBtns.find(b =>
            (state.langId && (b.dataset.lang === state.langId || b.id === state.langId)) ||
            (state.langText && b.textContent.toLowerCase().includes(state.langText.toLowerCase()))
          );
          if (match) match.click();
        }

        setTimeout(() => {
          const promptSel = document.getElementById('prompt-select');
          if (promptSel && typeof state.projectIndex === 'number' && promptSel.options[state.projectIndex]) {
            promptSel.selectedIndex = state.projectIndex;
            promptSel.dispatchEvent(new Event('change', { bubbles: true }));
          }

          setTimeout(() => {
            const codeEditor = document.getElementById('code-editor');
            if (codeEditor && typeof state.editorCode === 'string' && state.editorCode.length > 0) {
              codeEditor.value = state.editorCode;
              codeEditor.dispatchEvent(new Event('input', { bubbles: true }));
              if (typeof state.cursorPos === 'number') {
                codeEditor.selectionStart = codeEditor.selectionEnd = state.cursorPos;
              }
              if (typeof state.scrollTop === 'number') {
                codeEditor.scrollTop = state.scrollTop;
              }
            }
            const refreshBtn = document.getElementById('btn-refresh-preview');
            if (refreshBtn) refreshBtn.click();
          }, 120);
        }, 120);
      } catch (_) {}
    },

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
        if (k && k !== LAST_CLOUD_TS_KEY) dump[k] = localStorage.getItem(k);
      }
      return dump;
    },

    async persistSnapshot() {
      const dump = this.collectAllLocalData();
      const payload = JSON.stringify({
        updatedAt: Date.now(),
        data: dump
      });

      try {
        const db = await this.openDB();
        if (db) {
          const tx = db.transaction(this.STORE_NAME, 'readwrite');
          tx.objectStore(this.STORE_NAME).put(payload, 'full_snapshot');
        }
      } catch (_) {}

      try {
        if (window.Capacitor?.Plugins?.Preferences) {
          await window.Capacitor.Plugins.Preferences.set({
            key: 'misscode_vault_v1',
            value: payload
          });
        }
      } catch (_) {}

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
    },

    updateCloudButtonUI() {
      const btn = document.getElementById('btn-cloud-save-now');
      const lbl = document.getElementById('mc-cloud-time');
      if (!btn || !lbl) return;

      if (this._currentUser) {
        btn.classList.add('is-logged');
        btn.classList.remove('is-guest');
        btn.disabled = this._isSavingCloud;
        btn.textContent = this._isSavingCloud ? '⏳ Salvando...' : '☁️ Salvar Progresso';
        lbl.textContent = formatElapsedPt(this._lastCloudSavedAt);
      } else {
        btn.classList.remove('is-logged');
        btn.classList.add('is-guest');
        btn.disabled = false;
        btn.textContent = '☁️ Salvar Progresso';
        lbl.textContent = 'faça login para nuvem';
      }
    },

    async saveToCloudNow(triggerSource) {
      this.captureCurrentWorkspaceState();
      await this.persistSnapshot();

      const fb = await this.getFirebaseHandles();
      const user = (fb && fb.auth && fb.auth.currentUser) || this._currentUser;

      if (!user || !fb) {
        if (triggerSource === 'button') {
          const loginBtn = document.getElementById('btn-top-login') || document.querySelector('[data-action="login"], .login-trigger-btn');
          if (loginBtn) loginBtn.click();
          showToast('Entre na sua conta Google para salvar o progresso na nuvem.');
        } else if (triggerSource === 'shortcut') {
          showToast('Progresso salvo localmente (faça login para salvar na nuvem).');
        }
        return false;
      }

      if (this._isSavingCloud) return false;
      this._isSavingCloud = true;
      this.updateCloudButtonUI();

      try {
        const dump = this.collectAllLocalData();
        const now = Date.now();
        const userRef = fb.fsMod.doc(fb.db, 'users', user.uid);
        await fb.fsMod.setDoc(userRef, {
          misscodeVault: dump,
          updatedAt: now,
          email: user.email || '',
          displayName: user.displayName || ''
        }, { merge: true });

        this._lastCloudSavedAt = now;
        localStorage.setItem(LAST_CLOUD_TS_KEY, String(now));
        this._isSavingCloud = false;
        this.updateCloudButtonUI();
        showToast('Progresso salvo na nuvem com sucesso!');
        return true;
      } catch (_) {
        this._isSavingCloud = false;
        this.updateCloudButtonUI();
        showToast('Erro ao sincronizar com a nuvem. Tente novamente.');
        return false;
      }
    },

    async pullFromCloud(user) {
      try {
        const fb = await this.getFirebaseHandles();
        if (!fb || !user) return false;
        const userRef = fb.fsMod.doc(fb.db, 'users', user.uid);
        const snap = await fb.fsMod.getDoc(userRef);
        if (snap.exists() && snap.data()?.misscodeVault) {
          const cloudData = snap.data().misscodeVault;
          const cloudUpdatedAt = Number(snap.data().updatedAt || 0);
          let changed = false;

          Object.entries(cloudData).forEach(([k, v]) => {
            if (typeof v === 'string' && localStorage.getItem(k) !== v) {
              localStorage.setItem(k, v);
              changed = true;
            }
          });

          if (cloudUpdatedAt > 0) {
            this._lastCloudSavedAt = cloudUpdatedAt;
            localStorage.setItem(LAST_CLOUD_TS_KEY, String(cloudUpdatedAt));
          }

          if (changed) {
            await this.persistSnapshot();
            return true;
          }
        }
      } catch (_) {}
      return false;
    },

    async restoreIfEmpty() {
      const hasProgress = Object.keys(this.collectAllLocalData()).some(k =>
        k.includes('missia') || k.includes('misscode') || k.includes('saved') || k.includes('xp') || k === RESUME_KEY
      );
      if (hasProgress) {
        this.persistSnapshot();
        return false;
      }

      let rawSnapshot = null;

      try {
        if (window.Capacitor?.Plugins?.Preferences) {
          const res = await window.Capacitor.Plugins.Preferences.get({ key: 'misscode_vault_v1' });
          if (res && res.value) rawSnapshot = res.value;
        }
      } catch (_) {}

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
      this.captureCurrentWorkspaceState();
      const payload = JSON.stringify({
        app: 'MissCode',
        version: 2,
        exportedAt: new Date().toISOString(),
        data: this.collectAllLocalData()
      }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `progresso_misscode_${new Date().toISOString().slice(0, 10)}.misscode`;
      a.click();
      showToast('Arquivo de progresso exportado!');
    },

    importBackupFile() {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.misscode,.json,application/json';
      input.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
          try {
            const parsed = JSON.parse(ev.target.result);
            const data = parsed.data || parsed;
            if (!data || typeof data !== 'object') throw new Error();
            Object.entries(data).forEach(([k, v]) => {
              if (typeof v === 'string') localStorage.setItem(k, v);
            });
            await this.persistSnapshot();
            if (this._currentUser) {
              await this.saveToCloudNow('import');
            }
            sessionStorage.setItem('misscode_apply_resume', '1');
            window.location.reload();
          } catch (_) {
            showToast('Arquivo de progresso inválido.');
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
        if (k !== LAST_CLOUD_TS_KEY) this.persistSnapshot();
      };
      localStorage.removeItem = (k) => {
        origRemove(k);
        this.persistSnapshot();
      };
      window.addEventListener('pagehide', () => {
        this.captureCurrentWorkspaceState();
        this.persistSnapshot();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.captureCurrentWorkspaceState();
          this.persistSnapshot();
        }
      });

      window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          this.saveToCloudNow('shortcut');
        }
      }, true);
    }
  };

  window.MissCodeVault = MissCodeVault;
  MissCodeVault.installHook();
  MissCodeVault.restoreIfEmpty().then((restored) => {
    if (restored && !sessionStorage.getItem('misscode_reloaded_vault')) {
      sessionStorage.setItem('misscode_reloaded_vault', '1');
      sessionStorage.setItem('misscode_apply_resume', '1');
      window.location.reload();
    }
  });

  function setupSyncControls() {
    const saveProjBtn = document.getElementById('btn-save-project');
    const topbarLeft = document.querySelector('.topbar-left');
    const topbarActions = document.querySelector('.topbar-actions');

    if (saveProjBtn && !document.getElementById('mc-ei-wrap')) {
      const eiWrap = document.createElement('div');
      eiWrap.id = 'mc-ei-wrap';
      eiWrap.className = 'mc-ei-wrap';
      eiWrap.innerHTML = `
        <button type="button" id="btn-export-import-toggle" class="glass-btn">⇄ Exportar / Importar</button>
        <div id="mc-ei-menu" class="mc-ei-menu">
          <button type="button" class="mc-ei-item" id="mc-btn-export-all">
            <span>📤 Exportar Progresso (.misscode)</span>
            <small>Salva códigos, cronograma, desafios e onde parou</small>
          </button>
          <button type="button" class="mc-ei-item" id="mc-btn-import-all">
            <span>📥 Importar Progresso (.misscode)</span>
            <small>Restaura tudo e retoma exatamente de onde parou</small>
          </button>
        </div>
      `;
      saveProjBtn.replaceWith(eiWrap);

      const toggleBtn = document.getElementById('btn-export-import-toggle');
      const menu = document.getElementById('mc-ei-menu');

      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        menu.classList.toggle('is-open');
      });

      document.getElementById('mc-btn-export-all').addEventListener('click', () => {
        menu.classList.remove('is-open');
        MissCodeVault.exportBackupFile();
      });

      document.getElementById('mc-btn-import-all').addEventListener('click', () => {
        menu.classList.remove('is-open');
        MissCodeVault.importBackupFile();
      });

      document.addEventListener('click', (e) => {
        if (!eiWrap.contains(e.target)) menu.classList.remove('is-open');
      });
    }

    const hostContainer = topbarActions || topbarLeft;
    if (hostContainer && !document.getElementById('mc-cloud-box')) {
      const cloudBox = document.createElement('div');
      cloudBox.id = 'mc-cloud-box';
      cloudBox.className = 'mc-cloud-box';
      cloudBox.innerHTML = `
        <button type="button" id="btn-cloud-save-now" class="glass-btn mc-cloud-btn is-guest" title="Salvar progresso na nuvem (Ctrl+S)">☁️ Salvar Progresso</button>
        <span id="mc-cloud-time" class="mc-cloud-time">faça login para nuvem</span>
      `;
      hostContainer.insertBefore(cloudBox, hostContainer.firstChild);

      document.getElementById('btn-cloud-save-now').addEventListener('click', () => {
        MissCodeVault.saveToCloudNow('button');
      });
    }

    MissCodeVault.updateCloudButtonUI();
    setInterval(() => MissCodeVault.updateCloudButtonUI(), 1000);
  }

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

    if (!document.getElementById('mobile-tools-sheet')) {
      const sheet = document.createElement('div');
      sheet.id = 'mobile-tools-sheet';
      sheet.className = 'mobile-tools-sheet';
      sheet.innerHTML = `
        <div style="font-size:0.78rem;font-weight:700;color:#38bdf8;">Projeto & Progresso</div>
        <div id="mobile-select-slot"></div>
        <div class="mobile-tools-grid">
          <button type="button" class="glass-btn" id="mb-vault-export">📤 Exportar Progresso</button>
          <button type="button" class="glass-btn" id="mb-vault-import">📥 Importar Progresso</button>
          <button type="button" class="glass-btn primary-btn" data-proxy="btn-export-html">⬇️ Baixar .HTML</button>
          <button type="button" class="glass-btn" id="mb-cloud-sync">☁️ Salvar na Nuvem</button>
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

      document.getElementById('mb-cloud-sync').addEventListener('click', () => {
        sheet.classList.remove('is-open');
        MissCodeVault.saveToCloudNow('button');
      });
    }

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

  document.addEventListener('DOMContentLoaded', async () => {
    applyEnvClass();
    setupSyncControls();
    initMobileWorkspace();
    setTimeout(syncMobileContextChip, 450);

    if (sessionStorage.getItem('misscode_apply_resume') === '1') {
      sessionStorage.removeItem('misscode_apply_resume');
      setTimeout(() => MissCodeVault.applyResumeState(), 550);
    }

    setTimeout(async () => {
      const fb = await MissCodeVault.getFirebaseHandles();
      if (fb && fb.auth && fb.authMod) {
        fb.authMod.onAuthStateChanged(fb.auth, async (user) => {
          MissCodeVault._currentUser = user || null;
          MissCodeVault.updateCloudButtonUI();
          if (user) {
            const updatedFromCloud = await MissCodeVault.pullFromCloud(user);
            if (updatedFromCloud && !sessionStorage.getItem('misscode_cloud_synced_once')) {
              sessionStorage.setItem('misscode_cloud_synced_once', '1');
              sessionStorage.setItem('misscode_apply_resume', '1');
              window.location.reload();
            }
          }
        });
      }
    }, 600);
  });

  window.addEventListener('resize', () => {
    const prev = currentEnv;
    applyEnvClass();
    if (prev !== currentEnv && isMobileEnv()) initMobileWorkspace();
  });
})();
