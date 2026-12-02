(function () {
  function detectPlatformEnv() {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get('env');
    if (forced === 'web' || forced === 'android' || forced === 'ios') {
      return forced;
    }

    if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function') {
      const capPlat = window.Capacitor.getPlatform();
      if (capPlat === 'ios') return 'ios';
      if (capPlat === 'android') return 'android';
    }

    const ua = navigator.userAgent || '';
    const isSmallScreen = window.innerWidth <= 900;
    if (/iPhone|iPad|iPod/i.test(ua) && (isSmallScreen || window.navigator.standalone)) {
      return 'ios';
    }
    if (/Android/i.test(ua) && isSmallScreen) {
      return 'android';
    }
    if (isSmallScreen) {
      return 'android';
    }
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
      chip.addEventListener('click', () => {
        const sheet = document.getElementById('mobile-tools-sheet');
        if (sheet) sheet.classList.toggle('is-open');
      });
      topbarLeft.appendChild(chip);
    }

    if (topbarActions && !document.getElementById('mobile-more-btn')) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.id = 'mobile-more-btn';
      moreBtn.className = 'glass-btn mobile-more-btn';
      moreBtn.textContent = '⋯';
      moreBtn.setAttribute('aria-label', 'Mais opções');
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const sheet = document.getElementById('mobile-tools-sheet');
        if (sheet) sheet.classList.toggle('is-open');
      });
      topbarActions.insertBefore(moreBtn, topbarActions.firstChild);
    }

    if (!document.getElementById('mobile-tools-sheet')) {
      const sheet = document.createElement('div');
      sheet.id = 'mobile-tools-sheet';
      sheet.className = 'mobile-tools-sheet';
      sheet.innerHTML = `
        <div style="font-size:0.78rem;font-weight:700;color:#93c5fd;">Projeto & Ações Rápidas</div>
        <div id="mobile-select-slot"></div>
        <div class="mobile-tools-grid">
          <button type="button" class="glass-btn" data-proxy="btn-save-project">💾 Salvar</button>
          <button type="button" class="glass-btn primary-btn" data-proxy="btn-export-html">⬇️ Baixar .HTML</button>
          <button type="button" class="glass-btn" data-proxy="btn-export-code">📤 Exportar</button>
          <button type="button" class="glass-btn" id="mb-switch-lang-btn">📚 Trocar Linguagem</button>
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

      const switchLangBtn = document.getElementById('mb-switch-lang-btn');
      if (switchLangBtn) {
        switchLangBtn.addEventListener('click', () => {
          sheet.classList.remove('is-open');
          setMobileTab('langs');
        });
      }

      document.addEventListener('click', (e) => {
        if (!sheet.contains(e.target) && e.target.id !== 'mobile-more-btn' && e.target.id !== 'mobile-proj-chip') {
          sheet.classList.remove('is-open');
        }
      });
    }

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
        <button type="button" class="mb-nav-btn" data-tab="preview"><span class="mb-ico">👁️</span><span>Preview</span></button>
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
        const sheet = document.getElementById('mobile-tools-sheet');
        if (sheet && sheet.classList.contains('is-open')) {
          sheet.classList.remove('is-open');
          return;
        }
        const activeTab = document.body.dataset.mobileTab || 'editor';
        if (activeTab !== 'editor') {
          setMobileTab('editor');
        }
      });
    }

    syncMobileContextChip();
    setMobileTab('editor');
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyEnvClass();
    initMobileWorkspace();
    setTimeout(syncMobileContextChip, 400);
  });

  window.addEventListener('resize', () => {
    const prev = currentEnv;
    applyEnvClass();
    if (prev !== currentEnv && isMobileEnv()) {
      initMobileWorkspace();
    }
  });
})();
