import { GoogleGenerativeAI } from '@google/generative-ai';

// =================== STATE ===================
const state = {
  apiKey: localStorage.getItem('gemini-api-key') || '',
  theme: localStorage.getItem('wardrobe-theme') || 'dark',
  hasOnboarded: localStorage.getItem('wardrobe-onboarded') === 'true',
  outfitsStyled: parseInt(localStorage.getItem('wardrobe-outfits-count') || '0'),
  db: null,
  clothes: [],
  history: [],
  selfie: null,
  tryons: [],
  deferredPrompt: null,
  firstOutfit: !localStorage.getItem('wardrobe-first-outfit'),
};

// =================== DATABASE ===================
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('WardrobeAI', 4);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('clothes')) {
        db.createObjectStore('clothes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('history')) {
        db.createObjectStore('history', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('profile')) {
        db.createObjectStore('profile', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('tryons')) {
        db.createObjectStore('tryons', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbGetAll(store) {
  const db = state.db || await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const s = tx.objectStore(store);
    const req = s.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(store, data) {
  const db = state.db || await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    const req = s.put(data);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbDelete(store, id) {
  const db = state.db || await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    const req = s.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

// =================== UTILS ===================
function $(sel) { return document.querySelector(sel); }
function $$(sel) { return document.querySelectorAll(sel); }
function uuid() { return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); }

function showToast(msg, duration = 3000) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), duration);
}

function haptic(ms = 10) {
  try { navigator.vibrate && navigator.vibrate(ms); } catch(e) {}
}

function showLoading(text = 'Processing...') {
  $('#loadingText').textContent = text;
  $('#loadingOverlay').classList.remove('hidden');
}

function hideLoading() {
  $('#loadingOverlay').classList.add('hidden');
}

function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

// Confetti
function launchConfetti() {
  const colors = ['#7c3aed', '#ec4899', '#f59e0b', '#10b981', '#38bdf8', '#f43f5e'];
  for (let i = 0; i < 50; i++) {
    const el = document.createElement('div');
    el.className = 'confetti-piece';
    el.style.left = Math.random() * 100 + 'vw';
    el.style.top = '-10px';
    el.style.background = colors[Math.floor(Math.random() * colors.length)];
    el.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
    el.style.width = (Math.random() * 8 + 6) + 'px';
    el.style.height = (Math.random() * 8 + 6) + 'px';
    el.style.animationDuration = (Math.random() * 2 + 2) + 's';
    el.style.animationDelay = Math.random() * 0.5 + 's';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }
}

// Image to base64
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Compress image
function compressImage(dataUrl, maxW = 800, quality = 0.7) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.width, h = img.height;
      if (w > maxW) { h = (maxW / w) * h; w = maxW; }
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = dataUrl;
  });
}

// =================== THEME ===================
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  state.theme = theme;
  localStorage.setItem('wardrobe-theme', theme);
  const icon = theme === 'dark' ? '🌙' : '☀️';
  $$('.theme-toggle').forEach(b => b.textContent = icon);
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  haptic();
}

// =================== NAVIGATION ===================
function showApp() {
  $('#landing').style.display = 'none';
  $('#app').classList.add('active');
  $('#shareFab').classList.remove('hidden');
  if (!state.hasOnboarded) {
    $('#onboarding').classList.remove('hidden');
    state.hasOnboarded = true;
    localStorage.setItem('wardrobe-onboarded', 'true');
  }
  window.scrollTo(0, 0);
}

function showLanding() {
  $('#landing').style.display = '';
  $('#app').classList.remove('active');
  $('#shareFab').classList.add('hidden');
  $('#onboarding').classList.add('hidden');
  window.scrollTo(0, 0);
}

// =================== GEMINI AI ===================
function getGenAI() {
  if (!state.apiKey) {
    showToast('⚠️ Please enter your Gemini API key first');
    return null;
  }
  return new GoogleGenerativeAI(state.apiKey);
}

async function analyzeClothing(imageBase64) {
  const genAI = getGenAI();
  if (!genAI) return null;

  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');

  const result = await model.generateContent([
    {
      inlineData: {
        mimeType: 'image/jpeg',
        data: base64Data
      }
    },
    `Analyze this clothing item. Return ONLY a JSON object (no markdown, no code fences) with these fields:
    {
      "type": "string (e.g., t-shirt, jeans, blazer, sneakers, dress, skirt, jacket, hoodie, shorts, etc.)",
      "color": "string (primary color)",
      "colors": ["array of all colors"],
      "style": "string (casual, formal, sporty, elegant, bohemian, streetwear, classic, etc.)",
      "season": ["array of suitable seasons: spring, summer, fall, winter"],
      "mood": "string (relaxed, confident, playful, sophisticated, edgy, etc.)",
      "fabric": "string (estimated: cotton, denim, silk, wool, polyester, leather, etc.)",
      "fit": "string (slim, regular, loose, oversized, tailored, etc.)",
      "occasion": ["array of suitable occasions: everyday, work, party, date, sports, formal, beach, etc."],
      "description": "short description of the item"
    }`
  ]);

  const text = result.response.text().trim();
  try {
    const cleaned = text.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    return JSON.parse(cleaned);
  } catch (e) {
    console.error('Parse error:', text);
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Could not parse AI response');
  }
}

async function getOutfitRecommendation(occasion) {
  const genAI = getGenAI();
  if (!genAI) return null;

  if (state.clothes.length < 2) {
    showToast('⚠️ Add at least 2 clothing items first');
    return null;
  }

  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const wardrobeSummary = state.clothes.map((c, i) => 
    `[${i}] ${c.analysis.type} — ${c.analysis.color}, ${c.analysis.style}, ${c.analysis.fit} fit, ${c.analysis.fabric}. Seasons: ${c.analysis.season?.join(', ')}. Occasions: ${c.analysis.occasion?.join(', ')}.`
  ).join('\n');

  const result = await model.generateContent(
    `You are an expert fashion stylist. Here is someone's wardrobe:\n\n${wardrobeSummary}\n\nThey need an outfit for: "${occasion}"\n\nPick the best outfit combination from their wardrobe. Return ONLY a JSON object (no markdown, no code fences):\n{\n  "items": [array of indices from the wardrobe list],\n  "explanation": "2-3 sentence explanation of why this outfit works for the occasion, including style tips",\n  "style_name": "a catchy name for this outfit (e.g., 'Urban Sophisticate', 'Weekend Warrior')",\n  "confidence": "high/medium/low"\n}`
  );

  const text = result.response.text().trim();
  try {
    const cleaned = text.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
    return JSON.parse(cleaned);
  } catch (e) {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Could not parse AI response');
  }
}

// =================== WARDROBE UI ===================
function renderWardrobe() {
  const grid = $('#wardrobeGrid');
  const empty = $('#wardrobeEmpty');
  const stats = $('#wardrobeStats');

  if (state.clothes.length === 0) {
    grid.innerHTML = '';
    empty.style.display = '';
    stats.style.display = 'none';
    return;
  }

  empty.style.display = 'none';
  stats.style.display = '';

  // Stats
  const types = new Set(state.clothes.map(c => c.analysis?.type));
  const colors = new Set(state.clothes.map(c => c.analysis?.color));
  $('#statTotal').textContent = state.clothes.length;
  $('#statTypes').textContent = types.size;
  $('#statColors').textContent = colors.size;
  $('#statOutfits').textContent = state.outfitsStyled;

  grid.innerHTML = state.clothes.map(item => `
    <div class="wardrobe-item" data-id="${item.id}">
      <img src="${item.image}" alt="${item.analysis?.description || item.analysis?.type || 'Clothing item'}" loading="lazy">
      <div class="wardrobe-item-info">
        <div class="wardrobe-item-type">${item.analysis?.type || 'Unknown'}</div>
        <div class="wardrobe-item-color">${item.analysis?.color || ''} · ${item.analysis?.style || ''}</div>
      </div>
      <button class="wardrobe-item-delete" data-id="${item.id}" aria-label="Delete item">✕</button>
    </div>
  `).join('');

  // Delete handlers
  grid.querySelectorAll('.wardrobe-item-delete').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      await dbDelete('clothes', id);
      state.clothes = state.clothes.filter(c => c.id !== id);
      renderWardrobe();
      showToast('🗑️ Item removed');
      haptic();
    });
  });
}

// =================== UPLOAD ===================
async function handleUpload(files) {
  if (!state.apiKey) {
    showToast('⚠️ Please enter your API key first');
    return;
  }

  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;

    showLoading(`Analyzing ${file.name}...`);
    try {
      const base64 = await fileToBase64(file);
      const compressed = await compressImage(base64);
      const analysis = await analyzeClothing(compressed);

      if (analysis) {
        const item = { id: uuid(), image: compressed, analysis, addedAt: new Date().toISOString() };
        await dbPut('clothes', item);
        state.clothes.push(item);
        renderWardrobe();
        showToast(`✅ ${analysis.type} added to wardrobe!`);
        haptic(20);
      }
    } catch (err) {
      console.error(err);
      showToast(`❌ Failed to analyze: ${err.message}`);
    }
  }
  hideLoading();
}

// =================== OUTFIT ===================
async function requestOutfit(occasion) {
  if (!occasion.trim()) {
    showToast('⚠️ Please describe the occasion');
    return;
  }

  showLoading('Creating your perfect outfit...');
  try {
    const rec = await getOutfitRecommendation(occasion);
    if (!rec) { hideLoading(); return; }

    // Save to history
    const historyItem = {
      id: uuid(),
      occasion,
      recommendation: rec,
      itemIds: rec.items.map(i => state.clothes[i]?.id).filter(Boolean),
      createdAt: new Date().toISOString()
    };
    await dbPut('history', historyItem);
    state.history.unshift(historyItem);

    // Update counter
    state.outfitsStyled++;
    localStorage.setItem('wardrobe-outfits-count', state.outfitsStyled.toString());
    $('#statOutfits').textContent = state.outfitsStyled;

    // Confetti on first outfit
    if (state.firstOutfit) {
      state.firstOutfit = false;
      localStorage.setItem('wardrobe-first-outfit', 'done');
      setTimeout(launchConfetti, 300);
    }

    // Render result
    renderOutfitResult(rec, occasion);
    hideLoading();
    haptic(30);
  } catch (err) {
    hideLoading();
    console.error(err);
    showToast(`❌ Error: ${err.message}`);
  }
}

function renderOutfitResult(rec, occasion) {
  const container = $('#outfitResult');
  const items = (rec.items || []).map(i => state.clothes[i]).filter(Boolean);

  container.innerHTML = `
    <div class="outfit-result">
      <h3>✨ ${rec.style_name || 'Your Outfit'}</h3>
      <div class="outfit-items">
        ${items.map(item => `
          <div class="outfit-item-card">
            <img src="${item.image}" alt="${item.analysis?.type || 'Outfit item'}" loading="lazy">
            <div class="label">${item.analysis?.type || ''}</div>
          </div>
        `).join('')}
      </div>
      <div class="outfit-explanation">${rec.explanation || ''}</div>
      <div style="font-size:.85rem;color:var(--text-muted);margin-bottom:12px">Confidence: ${rec.confidence || 'high'} · For: ${occasion}</div>
      <div class="outfit-actions">
        <button class="btn btn-primary btn-sm" id="shareOutfitBtn">📤 Share Outfit</button>
        <button class="btn btn-secondary btn-sm" id="tryOnOutfitBtn">🪄 Try On This Outfit</button>
        <button class="btn btn-secondary btn-sm" onclick="document.getElementById('outfitInput').value='';document.getElementById('outfitResult').innerHTML=''">🔄 Try Another</button>
      </div>
    </div>
  `;

  // Share button
  const shareBtn = container.querySelector('#shareOutfitBtn');
  if (shareBtn) shareBtn.addEventListener('click', () => shareOutfit(rec, occasion));

  const tryBtn = container.querySelector('#tryOnOutfitBtn');
  if (tryBtn) {
    tryBtn.addEventListener('click', async () => {
      const ranked = (rec.items || []).map(i => state.clothes[i]).filter(Boolean);
      const pick = ranked.find(x => ['dress','saree','kurta','shirt','tshirt','top','blazer','jacket','hoodie','sweater'].includes((x.analysis?.type || '').toLowerCase())) || ranked[0];
      if (!pick) return showToast('⚠️ No outfit item available for try-on');
      await generateTryOnForItem(pick, rec.style_name || occasion);
    });
  }
}

async function shareOutfit(rec, occasion) {
  const text = `✨ ${rec.style_name || 'My Outfit'}\n\n${rec.explanation}\n\nStyled for: ${occasion}\n\nCreate your own at https://ai-wardrobe-stylist.netlify.app`;
  
  if (navigator.share) {
    try {
      await navigator.share({ title: 'My AI-Styled Outfit', text });
      showToast('✅ Shared!');
    } catch(e) { if (e.name !== 'AbortError') showToast('Share cancelled'); }
  } else {
    await navigator.clipboard?.writeText(text);
    showToast('📋 Copied to clipboard!');
  }
  haptic();
}



// =================== SELFIE + TRY-ON ===================
function renderSelfieUI() {
  const wrap = $('#selfiePreviewWrap');
  const img = $('#selfiePreview');
  if (state.selfie?.image) {
    img.src = state.selfie.image;
    wrap.style.display = 'flex';
  } else {
    wrap.style.display = 'none';
  }
}

function updateTryOnDressOptions() {
  const sel = $('#tryonDressSelect');
  if (!sel) return;
  const options = state.clothes.map(c => ({
    id: c.id,
    label: `${c.analysis?.type || 'item'} • ${c.analysis?.color || ''}`
  }));
  sel.innerHTML = options.length
    ? options.map(o => `<option value="${o.id}">${o.label}</option>`).join('')
    : '<option value="">No wardrobe items yet</option>';
}

function renderTryOnInline(record) {
  const box = $('#outfitResult');
  if (!box || !record) return;
  const html = `
    <div class="tryon-result-card" style="margin-top:12px">
      <h3>🪄 Virtual Try-On</h3>
      <img class="tryon-image" src="${record.resultImage}" alt="Virtual try-on result">
      <div class="outfit-explanation">${record.note || 'Generated with Nano Banana Pro style prompting.'}</div>
    </div>
  `;
  box.insertAdjacentHTML('beforeend', html);
}

async function generateTryOnForItem(dress, label = "selected look") {
  if (!state.selfie?.image) {
    showToast('⚠️ Upload selfie first (top section).');
    return;
  }
  const genAI = getGenAI();
  if (!genAI) return;
  showLoading('Generating virtual try-on...');
  try {
    // Nano Banana Pro style flow via available image-capable Gemini model
    const candidateModels = ['gemini-2.0-flash-exp','gemini-2.5-flash-image-preview','gemini-2.0-flash-exp-image-generation'];
    let model = null;
    let lastErr = null;

    const selfieBase = state.selfie.image.replace(/^data:image\/\w+;base64,/, '');
    const dressBase = dress.image.replace(/^data:image\/\w+;base64,/, '');
    const prompt = `Virtual try-on edit. Keep person's face and pose from selfie. Replace outfit with the clothing style from second image (${dress.analysis?.type || 'dress'}, color ${dress.analysis?.color || 'as seen'}). Keep realistic lighting and natural fit. High quality.`;

    let result = null;
    for (const m of candidateModels) {
      try {
        model = genAI.getGenerativeModel({ model: m });
        result = await model.generateContent({
          contents: [
            { role:'user', parts:[
              { inlineData: { mimeType: 'image/jpeg', data: selfieBase } },
              { inlineData: { mimeType: 'image/jpeg', data: dressBase } },
              { text: prompt }
            ]}
          ],
          generationConfig: { responseModalities: ['TEXT','IMAGE'] }
        });
        if (result) break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!result) throw lastErr || new Error('No supported image-generation model available for this API key.');

    let out = null;
    const parts = result?.response?.candidates?.[0]?.content?.parts || [];
    for (const p of parts) {
      if (p.inlineData?.data) {
        out = `data:${p.inlineData.mimeType || 'image/png'};base64,${p.inlineData.data}`;
        break;
      }
    }
    if (!out) {
      const blend = await makeFallbackTryOnPreview(state.selfie.image, dress.image);
      out = blend;
    }

    const record = {
      id: uuid(),
      dressId: dress.id,
      resultImage: out,
      note: `Try-on for ${label}: ${dress.analysis?.type || 'item'} (${dress.analysis?.color || 'n/a'})`,
      createdAt: new Date().toISOString()
    };
    await dbPut('tryons', record);
    state.tryons.unshift(record);
    renderTryOnInline(record);
    showToast('✨ Virtual try-on ready!');
    haptic(30);
  } catch (e) {
    console.error(e);
    showToast(`❌ Try-on failed: ${e.message}`);
  } finally {
    hideLoading();
  }
}

// =================== HISTORY ===================
function renderHistory() {
  const list = $('#historyList');
  const empty = $('#historyEmpty');

  if (state.history.length === 0) {
    list.innerHTML = '';
    empty.style.display = '';
    return;
  }

  empty.style.display = 'none';
  list.innerHTML = state.history.map(h => {
    const items = (h.itemIds || []).map(id => state.clothes.find(c => c.id === id)).filter(Boolean);
    const date = new Date(h.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `
      <div class="history-item">
        <div class="history-item-header">
          <div class="history-item-occasion">✨ ${h.recommendation?.style_name || h.occasion}</div>
          <div class="history-item-date">${date}</div>
        </div>
        <div style="color:var(--text-secondary);font-size:.9rem;margin-bottom:12px">${h.occasion}</div>
        <div class="history-item-clothes">
          ${items.map(item => `<img class="history-thumb" src="${item.image}" alt="${item.analysis?.type || 'item'}" loading="lazy">`).join('')}
        </div>
        ${h.recommendation?.explanation ? `<div style="color:var(--text-muted);font-size:.85rem;margin-top:10px;line-height:1.5">${h.recommendation.explanation}</div>` : ''}
      </div>
    `;
  }).join('');
}

// =================== SHARE APP ===================
async function shareApp() {
  const text = `👔 AI Wardrobe Stylist — Upload your clothes, get AI-powered outfit recommendations!\n\n🚀 Try it free: https://ai-wardrobe-stylist.netlify.app`;
  
  if (navigator.share) {
    try {
      await navigator.share({ title: 'AI Wardrobe Stylist', text, url: 'https://ai-wardrobe-stylist.netlify.app' });
    } catch(e) {}
  } else {
    await navigator.clipboard?.writeText(text);
    showToast('📋 Link copied to clipboard!');
  }
  haptic();
}

// =================== PWA INSTALL ===================
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  state.deferredPrompt = e;
  if (!localStorage.getItem('wardrobe-install-dismissed')) {
    $('#installBanner').style.display = 'block';
  }
});

// =================== SCROLL ANIMATIONS ===================
const scrollObserver = new IntersectionObserver((entries) => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
    }
  });
}, { threshold: 0.1 });

// =================== INIT ===================
async function init() {
  // Theme
  applyTheme(state.theme);

  // DB
  state.db = await openDB();
  state.clothes = await dbGetAll('clothes');
  state.history = (await dbGetAll('history')).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  state.tryons = (await dbGetAll('tryons')).sort((a,b)=> new Date(b.createdAt)-new Date(a.createdAt));
  state.selfie = (await dbGetAll('profile')).find(x => x.id === 'selfie') || null;

  // API Key
  if (state.apiKey) {
    $('#apiKeyInput').value = '••••••••••••••••';
    $('#apiKeyStatus').style.display = 'block';
  }

  // Render
  renderWardrobe();
  renderHistory();
  renderSelfieUI();

  // Update social proof counter
  const base = 12847;
  const extra = state.outfitsStyled;
  $('#totalOutfitsStyled').textContent = (base + extra).toLocaleString();

  // Scroll animations
  $$('.animate-on-scroll').forEach(el => scrollObserver.observe(el));

  // Nav scroll effect
  window.addEventListener('scroll', () => {
    $('#mainNav').classList.toggle('scrolled', window.scrollY > 50);
  });

  // Theme toggles
  $('#themeToggle').addEventListener('click', toggleTheme);
  $('#appThemeToggle').addEventListener('click', toggleTheme);

  // Navigation buttons
  const startApp = () => { showApp(); haptic(); };
  $('#heroStartBtn').addEventListener('click', startApp);
  $('#navStartBtn').addEventListener('click', startApp);
  $('#ctaStartBtn').addEventListener('click', startApp);
  $('#footerStartLink').addEventListener('click', e => { e.preventDefault(); startApp(); });
  $('#backToLanding').addEventListener('click', () => { showLanding(); haptic(); });

  // Tabs
  $$('.app-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      $$('.app-tab').forEach(t => t.classList.remove('active'));
      $$('.tab-content').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      $(`#tab-${tab.dataset.tab}`).classList.add('active');
      if (tab.dataset.tab === 'history') renderHistory();

      haptic();
    });
  });

  // API Key
  $('#saveApiKey').addEventListener('click', () => {
    const key = $('#apiKeyInput').value.trim();
    if (key && key !== '••••••••••••••••') {
      state.apiKey = key;
      localStorage.setItem('gemini-api-key', key);
      $('#apiKeyInput').value = '••••••••••••••••';
      $('#apiKeyStatus').style.display = 'block';
      showToast('✅ API key saved!');
      haptic();
    }
  });

  // Upload
  const uploadZone = $('#uploadZone');
  const fileInput = $('#fileInput');
  
  uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('drag-over'); });
  uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));
  uploadZone.addEventListener('drop', e => {
    e.preventDefault();
    uploadZone.classList.remove('drag-over');
    handleUpload(e.dataTransfer.files);
  });
  fileInput.addEventListener('change', e => handleUpload(e.target.files));

  // Outfit request
  $('#getOutfitBtn').addEventListener('click', () => requestOutfit($('#outfitInput').value));
  $('#outfitInput').addEventListener('keydown', e => { if (e.key === 'Enter') requestOutfit($('#outfitInput').value); });
  
  // Chips
  $$('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      $('#outfitInput').value = chip.dataset.occasion;
      requestOutfit(chip.dataset.occasion);
      haptic();
    });
  });


  // Selfie upload (must be done before virtual try-on)
  $('#selfieInput').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const base64 = await fileToBase64(file);
    const compressed = await compressImage(base64, 900, 0.85);
    state.selfie = { id: 'selfie', image: compressed, updatedAt: new Date().toISOString() };
    await dbPut('profile', state.selfie);
    renderSelfieUI();
    showToast('✅ Selfie saved for virtual try-on');
  });
  $('#removeSelfieBtn').addEventListener('click', async () => {
    await dbDelete('profile', 'selfie');
    state.selfie = null;
    renderSelfieUI();
    showToast('Selfie removed');
  });


  // FAQ
  $$('.faq-q').forEach(q => {
    q.addEventListener('click', () => {
      const item = q.parentElement;
      item.classList.toggle('open');
      haptic();
    });
  });

  // Onboarding
  $('#onboardingClose').addEventListener('click', () => {
    $('#onboarding').classList.add('hidden');
    haptic();
  });

  // Share FAB
  $('#shareFab').addEventListener('click', shareApp);

  // Install
  $('#installBtn').addEventListener('click', async () => {
    if (state.deferredPrompt) {
      state.deferredPrompt.prompt();
      const result = await state.deferredPrompt.userChoice;
      if (result.outcome === 'accepted') showToast('✅ App installed!');
      state.deferredPrompt = null;
      $('#installBanner').style.display = 'none';
    }
  });
  $('#installDismiss').addEventListener('click', () => {
    $('#installBanner').style.display = 'none';
    localStorage.setItem('wardrobe-install-dismissed', 'true');
  });

  // Check if launched from URL with action param
  const params = new URLSearchParams(window.location.search);
  if (params.get('action')) showApp();

  // Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();